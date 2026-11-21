import type { FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { passwordResets, sessions, trustedDevices, users } from "../../db/schema/index.ts";
import { type Clock, hours } from "../../lib/clock.ts";
import { AppError, passwordCommon } from "../../lib/errors.ts";
import { hashSecret, isCommonPassword } from "../../lib/passwords.ts";
import { hashToken, newId, newToken } from "../../lib/security.ts";
import type { Mailer } from "../../mail/mailer.ts";
import { passwordResetMail } from "../../mail/templates.ts";

/** FR-AUTH-008: a reset link works once, within 1 hour. */
export const RESET_TTL_MS = hours(1);

export interface ResetDeps {
  db: Db;
  clock: Clock;
  mailer: Mailer;
  appUrl: string;
}

/**
 * Emails a reset link if the address belongs to an active user. The caller always answers 202 either way, and
 * the mail is not awaited, so neither the answer nor its timing tells a stranger whether an account exists.
 */
export async function requestPasswordReset(
  deps: ResetDeps,
  email: string,
  options: { request?: FastifyRequest; onMailError?: (err: unknown) => void } = {},
) {
  const [user] = await deps.db.select().from(users).where(eq(users.email, email));
  if (!user || user.status !== "active" || !user.passwordHash) return;

  const token = newToken();
  const now = deps.clock.now();
  await deps.db.insert(passwordResets).values({
    id: newId(),
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + RESET_TTL_MS),
    createdAt: now,
  });
  await audit(deps.db, {
    action: "auth.password_reset_requested",
    userId: user.id,
    request: options.request,
  });

  const mail = passwordResetMail({
    to: user.email,
    name: user.displayName,
    link: `${deps.appUrl}/reset/${token}`,
    lang: user.language,
  });
  deps.mailer.send(mail).catch((err: unknown) => options.onMailError?.(err));
}

/**
 * Sets the new password. Every session and every trusted device of that user ends, so whoever knew the old
 * password is signed out, and the next login asks for the 2FA code again (US-03).
 */
/**
 * Looks up a reset link. Used and unknown links get the same answer, so a link can't be probed. The reset page
 * calls this when it opens, so nobody types a new password twice into a dead link.
 */
export async function checkPasswordReset(deps: Pick<ResetDeps, "db" | "clock">, token: string) {
  const [reset] = await deps.db
    .select()
    .from(passwordResets)
    .where(eq(passwordResets.tokenHash, hashToken(token)));
  if (!reset || reset.usedAt) throw new AppError(404, "RESET_INVALID", "errors.reset.invalid");
  if (reset.expiresAt <= deps.clock.now()) throw new AppError(410, "RESET_EXPIRED", "errors.reset.expired");
  return reset;
}

export async function confirmPasswordReset(
  deps: Pick<ResetDeps, "db" | "clock">,
  token: string,
  password: string,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  const reset = await checkPasswordReset(deps, token);
  if (isCommonPassword(password)) throw passwordCommon();

  const passwordHash = await hashSecret(password);
  await deps.db.transaction(async (tx) => {
    const claimed = await tx
      .update(passwordResets)
      .set({ usedAt: now })
      .where(and(eq(passwordResets.id, reset.id), isNull(passwordResets.usedAt)))
      .returning({ id: passwordResets.id });
    if (claimed.length === 0) throw new AppError(404, "RESET_INVALID", "errors.reset.invalid");

    await tx
      .update(users)
      .set({ passwordHash, failedLogins: 0, lockedUntil: null, updatedAt: now })
      .where(eq(users.id, reset.userId));
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.userId, reset.userId), isNull(sessions.revokedAt)));
    await tx
      .update(trustedDevices)
      .set({ revokedAt: now })
      .where(and(eq(trustedDevices.userId, reset.userId), isNull(trustedDevices.revokedAt)));
    await audit(tx, { action: "auth.password_reset", userId: reset.userId, request });
  });
}
