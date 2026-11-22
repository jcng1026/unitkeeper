import { eq } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import { invitations, users } from "../../db/schema/index.ts";
import { type Clock, hours } from "../../lib/clock.ts";
import { AppError } from "../../lib/errors.ts";
import { hashToken, newId, newToken } from "../../lib/security.ts";
import { audit } from "../../audit/write.ts";
import type { Mailer } from "../../mail/mailer.ts";
import { invitationMail } from "../../mail/templates.ts";
import type { FastifyRequest } from "fastify";

/** FR-AUTH-002: an invitation link is single-use and expires after 72 hours. */
export const INVITATION_TTL_MS = hours(72);

export interface InviteInput {
  email: string;
  displayName: string;
  role: "admin" | "agent";
  invitedBy: string | null;
  language?: "en" | "zh-CN";
}

export interface InviteDeps {
  db: Db;
  clock: Clock;
  mailer: Mailer;
  appUrl: string;
}

/**
 * Creates an invited user and a single-use invitation, writes the audit entry in the same transaction, then
 * emails the link. Returns the link too, for the create-admin command (which prints it instead of mailing).
 */
export async function inviteUser(
  deps: InviteDeps,
  input: InviteInput,
  options: { request?: FastifyRequest; sendMail?: boolean } = {},
) {
  const token = newToken();
  const userId = newId();
  const now = deps.clock.now();

  await deps.db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, input.email));
    if (existing) throw new AppError(409, "EMAIL_TAKEN", "errors.users.emailTaken");

    await tx.insert(users).values({
      id: userId,
      email: input.email,
      displayName: input.displayName,
      role: input.role,
      status: "invited",
      language: input.language ?? "en",
    });
    await tx.insert(invitations).values({
      id: newId(),
      userId,
      tokenHash: hashToken(token),
      invitedBy: input.invitedBy,
      expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
    });
    await audit(tx, {
      action: input.invitedBy ? "user.invited" : "admin.bootstrap",
      userId: input.invitedBy,
      entityType: "user",
      entityId: userId,
      details: { role: input.role },
      request: options.request,
    });
  });

  const link = `${deps.appUrl}/invite/${token}`;
  if (options.sendMail !== false) {
    await deps.mailer.send(
      invitationMail({ to: input.email, name: input.displayName, link, lang: input.language ?? "en" }),
    );
  }
  return { userId, link };
}

/**
 * Looks up an invitation from the link's token (US-01: expired and used links are refused).
 * Unknown and already-used tokens get the same answer, so the link can't be probed.
 */
export async function checkInvitation(db: Db, clock: Clock, token: string) {
  const [row] = await db
    .select({ invitation: invitations, user: users })
    .from(invitations)
    .innerJoin(users, eq(users.id, invitations.userId))
    .where(eq(invitations.tokenHash, hashToken(token)));

  // A deactivated invitee's link stops working too (US-04): same answer as a used or unknown link.
  if (!row || row.invitation.usedAt || row.user.status !== "invited") {
    throw new AppError(404, "INVITATION_INVALID", "errors.invite.invalid");
  }
  if (row.invitation.expiresAt.getTime() <= clock.now().getTime()) {
    throw new AppError(410, "INVITATION_EXPIRED", "errors.invite.expired");
  }
  return { invitation: row.invitation, user: row.user };
}
