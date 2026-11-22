import type { FastifyRequest } from "fastify";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import { createSession } from "../../auth/session.ts";
import {
  enrolmentQr,
  newRecoveryCodes,
  newTotpSecret,
  normaliseRecoveryCode,
  verifyTotp,
} from "../../auth/totp.ts";
import type { Db } from "../../db/client.ts";
import { invitations, recoveryCodes, users } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, passwordCommon, totpInvalid } from "../../lib/errors.ts";
import { hashSecret, isCommonPassword } from "../../lib/passwords.ts";
import { open, seal } from "../../lib/secret-box.ts";
import { newId } from "../../lib/security.ts";
import { checkInvitation } from "../users/invitations.ts";

export interface EnrolDeps {
  db: Db;
  clock: Clock;
  /** 32-byte AES key from TOTP_KEY. */
  totpKey: Buffer;
}

/**
 * US-02 step 1: the invitee sets a password and gets a QR code for their authenticator app.
 * The invitation stays open until step 2 succeeds, so closing the tab halfway doesn't waste the link;
 * opening it again simply starts over with a new password and a new QR code.
 */
export async function acceptInvitation(deps: EnrolDeps, token: string, password: string) {
  const { user } = await checkInvitation(deps.db, deps.clock, token);
  if (user.status !== "invited") throw new AppError(404, "INVITATION_INVALID", "errors.invite.invalid");
  if (isCommonPassword(password)) {
    throw passwordCommon();
  }

  const secret = newTotpSecret();
  await deps.db
    .update(users)
    .set({
      passwordHash: await hashSecret(password),
      totpSecretEnc: seal(deps.totpKey, secret, user.id),
      updatedAt: deps.clock.now(),
    })
    .where(and(eq(users.id, user.id), eq(users.status, "invited")));

  return { userId: user.id, totp: { qr: await enrolmentQr(secret, user.email), secret } };
}

/**
 * FR-AUTH-013: an Admin reset this user's 2FA (lost phone). Their password was just checked at sign-in, so
 * they get a new secret and QR code, and finish with the same step as a new user (completeEnrolment).
 */
export async function startReenrolment(deps: EnrolDeps, user: { id: string; email: string }) {
  const secret = newTotpSecret();
  await deps.db
    .update(users)
    .set({ totpSecretEnc: seal(deps.totpKey, secret, user.id), updatedAt: deps.clock.now() })
    .where(and(eq(users.id, user.id), eq(users.status, "active"), isNull(users.totpEnrolledAt)));
  return { qr: await enrolmentQr(secret, user.email), secret };
}

/** Invited users, and active users whose 2FA an Admin reset, are the ones who may (re)enrol. */
const mayEnrol = and(inArray(users.status, ["invited", "active"]), isNull(users.totpEnrolledAt));

/**
 * US-02 step 2 (and re-enrolment, FR-AUTH-013): the first correct 6-digit code proves the app is set up. In
 * one transaction the user becomes active, any invitation is used up, ten recovery codes are stored (hashed),
 * a session starts and the audit log records it. The recovery codes are returned this once and can never be
 * shown again.
 */
export async function completeEnrolment(
  deps: EnrolDeps,
  userId: string,
  code: string,
  request?: FastifyRequest,
) {
  const [user] = await deps.db.select().from(users).where(eq(users.id, userId));
  const canEnrol = user && (user.status === "invited" || user.status === "active") && !user.totpEnrolledAt;
  if (!user || !canEnrol || !user.totpSecretEnc || !user.passwordHash) {
    throw new AppError(401, "ENROLMENT_EXPIRED", "errors.auth.enrolmentExpired");
  }
  if (!verifyTotp(open(deps.totpKey, user.totpSecretEnc, user.id), code, deps.clock)) {
    throw totpInvalid();
  }

  // Hash before the transaction: ten Argon2 hashes take about a second, and a transaction shouldn't wait on that.
  const codes = newRecoveryCodes();
  const hashes = await Promise.all(codes.map((c) => hashSecret(normaliseRecoveryCode(c))));
  const now = deps.clock.now();

  const session = await deps.db.transaction(async (tx) => {
    // "not enrolled yet" in the WHERE makes a double-submit harmless: only the first request finds the row.
    const activated = await tx
      .update(users)
      .set({ status: "active", totpEnrolledAt: now, failedLogins: 0, updatedAt: now })
      .where(and(eq(users.id, userId), mayEnrol))
      .returning({ id: users.id });
    if (activated.length === 0) throw new AppError(401, "ENROLMENT_EXPIRED", "errors.auth.enrolmentExpired");

    await tx
      .update(invitations)
      .set({ usedAt: now })
      .where(and(eq(invitations.userId, userId), isNull(invitations.usedAt)));
    await tx.insert(recoveryCodes).values(hashes.map((codeHash) => ({ id: newId(), userId, codeHash })));
    await audit(tx, {
      action: "user.enrolled",
      userId,
      entityType: "user",
      entityId: userId,
      details: { reenrolment: user.status === "active" },
      request,
    });
    return createSession(tx, userId, deps.clock, request);
  });

  return { recoveryCodes: codes, session };
}
