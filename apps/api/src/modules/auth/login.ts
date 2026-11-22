import type { FastifyRequest } from "fastify";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import { TRUSTED_TTL_MS } from "../../auth/cookies.ts";
import { createSession } from "../../auth/session.ts";
import { normaliseRecoveryCode, verifyTotp } from "../../auth/totp.ts";
import type { Db } from "../../db/client.ts";
import { recoveryCodes, trustedDevices, users } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, invalidCredentials, totpInvalid, unauthenticated } from "../../lib/errors.ts";
import { hashSecret, verifySecret } from "../../lib/passwords.ts";
import { open } from "../../lib/secret-box.ts";
import { hashToken, newId, newToken } from "../../lib/security.ts";

export interface LoginDeps {
  db: Db;
  clock: Clock;
  totpKey: Buffer;
}

/** FR-AUTH-005: 5 failures in a row lock the account for 15 minutes. */
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60_000;

type User = typeof users.$inferSelect;

/**
 * A hash nobody's password matches. Checking against it when the email is unknown makes "no such user" take as
 * long as "wrong password", so response timing can't be used to find out which emails have accounts.
 */
let decoy: Promise<string> | undefined;

function assertNotLocked(user: User, now: Date) {
  if (user.lockedUntil && user.lockedUntil > now) {
    throw new AppError(403, "ACCOUNT_LOCKED", "errors.auth.accountLocked", {
      lockedUntil: user.lockedUntil.toISOString(),
    });
  }
}

/** Counts one failure (wrong password or wrong code); the fifth in a row locks the account. */
async function recordFailure(deps: LoginDeps, user: User, reason: string, request?: FastifyRequest) {
  const now = deps.clock.now();
  // "failed_logins + 1" in SQL, not in JavaScript: two requests at once can't both read 4 and write 5.
  const [row] = await deps.db
    .update(users)
    .set({ failedLogins: sql`${users.failedLogins} + 1` })
    .where(eq(users.id, user.id))
    .returning({ failedLogins: users.failedLogins });
  await audit(deps.db, { action: "auth.login_failed", userId: user.id, details: { reason }, request });

  if ((row?.failedLogins ?? 0) >= MAX_FAILURES) {
    const lockedUntil = new Date(now.getTime() + LOCK_MS);
    await deps.db.update(users).set({ failedLogins: 0, lockedUntil }).where(eq(users.id, user.id));
    await audit(deps.db, {
      action: "auth.locked",
      userId: user.id,
      details: { lockedUntil: lockedUntil.toISOString() },
      request,
    });
  }
}

/**
 * Login step 1 (FR-AUTH-004/005/007): email and password. Returns the user, and whether this browser's
 * "trusted device" cookie lets it skip the TOTP step.
 */
export async function checkPassword(
  deps: LoginDeps,
  input: { email: string; password: string; trustedToken?: string },
  request?: FastifyRequest,
) {
  const [user] = await deps.db.select().from(users).where(eq(users.email, input.email));
  if (!user || user.status !== "active" || !user.passwordHash) {
    decoy ??= hashSecret("decoy password nobody has");
    await verifySecret(input.password, await decoy);
    await audit(deps.db, {
      action: "auth.login_failed",
      details: { reason: "unknown-or-inactive", email: input.email },
      request,
    });
    throw invalidCredentials();
  }

  // A locked account is refused even with the right password (US-03: "even correctly").
  assertNotLocked(user, deps.clock.now());
  if (!(await verifySecret(input.password, user.passwordHash))) {
    await recordFailure(deps, user, "password", request);
    throw invalidCredentials();
  }
  // An Admin reset this user's 2FA (FR-AUTH-013): after the password comes setting up 2FA again.
  if (!user.totpEnrolledAt) return { user, trusted: false, enrolmentRequired: true };

  const trusted = input.trustedToken ? await isTrustedDevice(deps, user.id, input.trustedToken) : false;
  return { user, trusted, enrolmentRequired: false };
}

async function isTrustedDevice(deps: LoginDeps, userId: string, token: string) {
  const [row] = await deps.db
    .select({ id: trustedDevices.id })
    .from(trustedDevices)
    .where(
      and(
        eq(trustedDevices.tokenHash, hashToken(token)),
        eq(trustedDevices.userId, userId),
        isNull(trustedDevices.revokedAt),
        gt(trustedDevices.expiresAt, deps.clock.now()),
      ),
    );
  return row !== undefined;
}

/**
 * Login step 2 (FR-AUTH-004): a code from the authenticator app, or a recovery code (each works once).
 * Wrong codes count towards the lockout too, so the six digits can't be guessed through this door.
 */
export async function checkSecondFactor(
  deps: LoginDeps,
  userId: string,
  input: { code?: string; recoveryCode?: string },
  request?: FastifyRequest,
): Promise<"totp" | "recovery-code"> {
  const [user] = await deps.db.select().from(users).where(eq(users.id, userId));
  if (!user || user.status !== "active" || !user.totpSecretEnc || !user.totpEnrolledAt)
    throw unauthenticated();
  assertNotLocked(user, deps.clock.now());

  if (input.code !== undefined) {
    if (verifyTotp(open(deps.totpKey, user.totpSecretEnc, user.id), input.code, deps.clock)) return "totp";
  } else if (input.recoveryCode !== undefined && (await useRecoveryCode(deps, user.id, input.recoveryCode))) {
    return "recovery-code";
  }
  await recordFailure(deps, user, "second-factor", request);
  throw totpInvalid();
}

async function useRecoveryCode(deps: LoginDeps, userId: string, typed: string): Promise<boolean> {
  const unused = await deps.db
    .select()
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
  const normalised = normaliseRecoveryCode(typed);
  for (const row of unused) {
    if (await verifySecret(normalised, row.codeHash)) {
      // "used_at IS NULL" again here: if two requests race with the same code, only one wins.
      const used = await deps.db
        .update(recoveryCodes)
        .set({ usedAt: deps.clock.now() })
        .where(and(eq(recoveryCodes.id, row.id), isNull(recoveryCodes.usedAt)))
        .returning({ id: recoveryCodes.id });
      return used.length === 1;
    }
  }
  return false;
}

/**
 * Both steps passed: clear the failure count, start a fresh session (a new id on every login prevents session
 * fixation), optionally remember this browser for 30 days, and record the login.
 */
export async function finishLogin(
  deps: LoginDeps,
  userId: string,
  options: { method: string; trustDevice: boolean },
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  return deps.db.transaction(async (tx) => {
    await tx.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, userId));
    const session = await createSession(tx, userId, deps.clock, request);
    let trustedToken: string | undefined;
    if (options.trustDevice) {
      trustedToken = newToken();
      await tx.insert(trustedDevices).values({
        id: newId(),
        userId,
        tokenHash: hashToken(trustedToken),
        label: request?.headers["user-agent"]?.slice(0, 200) ?? null,
        expiresAt: new Date(now.getTime() + TRUSTED_TTL_MS),
        createdAt: now,
      });
    }
    await audit(tx, {
      action: "auth.login",
      userId,
      details: { method: options.method, trustDevice: options.trustDevice },
      request,
    });
    return { session, trustedToken };
  });
}
