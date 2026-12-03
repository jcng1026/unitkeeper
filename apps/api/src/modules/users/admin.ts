import type { FastifyRequest } from "fastify";
import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import { IDLE_TIMEOUT_MS } from "../../auth/session.ts";
import type { Db } from "../../db/client.ts";
import { recoveryCodes, sessions, trustedDevices, users } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { onAgentDeactivated, onUserReactivated } from "../viewings/service.ts";
import { AppError, notFound } from "../../lib/errors.ts";

/** A transaction: the guards and the changes they protect must happen together. */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface AdminDeps {
  db: Db;
  clock: Clock;
}

const lastAdmin = () => new AppError(409, "LAST_ADMIN", "errors.users.lastAdmin");

/** A session counts as active until it is revoked or has been idle for 12 hours (FR-AUTH-006). */
const activeSession = (clock: Clock) =>
  and(isNull(sessions.revokedAt), gt(sessions.lastSeenAt, new Date(clock.now().getTime() - IDLE_TIMEOUT_MS)));

/** Everyone, for the Users screen: active first, then invited, then deactivated; by name within each group. */
export async function listUsers(deps: AdminDeps) {
  // Over every session, ended ones included: signing out or timing out mustn't erase when someone was last here.
  // mapWith: read the raw SQL value like that timestamp column, so it becomes a Date (and ISO in JSON), not
  // Postgres's own "2026-11-22 06:23:14+00" text, which some browsers (Safari) can't parse.
  const lastSeen =
    sql<Date | null>`(select max(s.last_seen_at) from sessions s where s.user_id = ${users.id})`.mapWith(
      sessions.lastSeenAt,
    );
  return deps.db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      status: users.status,
      language: users.language,
      totpEnrolled: sql<boolean>`${users.totpEnrolledAt} is not null`,
      lockedUntil: users.lockedUntil,
      createdAt: users.createdAt,
      lastSeenAt: lastSeen,
      activeSessions: sql<number>`count(${sessions.id})::int`,
    })
    .from(users)
    .leftJoin(sessions, and(eq(sessions.userId, users.id), activeSession(deps.clock)))
    .groupBy(users.id)
    .orderBy(
      sql`case ${users.status} when 'active' then 0 when 'invited' then 1 else 2 end`,
      asc(users.displayName),
    );
}

async function findUser(db: Db | Tx, id: string) {
  const [user] = await db.select().from(users).where(eq(users.id, id));
  if (!user) throw notFound();
  return user;
}

/**
 * FR-AUTH-012: never leave UnitKeeper without an active Admin. The active Admins' rows are locked
 * (SELECT … FOR UPDATE) until the transaction ends, so two Admins demoting each other at the same moment
 * can't both see "there's another Admin" and both succeed.
 */
async function assertNotLastAdmin(tx: Tx, userId: string) {
  const admins = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.status, "active")))
    .for("update");
  if (admins.length <= 1 && admins.some((a) => a.id === userId)) throw lastAdmin();
}

/** Ends every session and trusted device of a user; their next request is sent to the sign-in page. */
async function signOutEverywhere(tx: Tx, userId: string, now: Date) {
  const ended = await tx
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  await tx
    .update(trustedDevices)
    .set({ revokedAt: now })
    .where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt)));
  return ended.length;
}

/** Change a user's role. Takes effect on their next request: the role is read from the database every time. */
export async function changeRole(
  deps: AdminDeps,
  actorId: string,
  userId: string,
  role: "admin" | "agent",
  request?: FastifyRequest,
) {
  return deps.db.transaction(async (tx) => {
    const user = await findUser(tx, userId);
    if (user.role === role) return user;
    if (user.role === "admin") await assertNotLastAdmin(tx, userId);
    const [updated] = await tx
      .update(users)
      .set({ role, updatedAt: deps.clock.now() })
      .where(eq(users.id, userId))
      .returning();
    await audit(tx, {
      action: "user.role_changed",
      userId: actorId,
      entityType: "user",
      entityId: userId,
      details: { from: user.role, to: role },
      request,
    });
    return updated ?? user;
  });
}

/**
 * FR-AUTH-010: deactivation blocks sign-in and ends every session at once. The user is never deleted, so
 * their name stays on everything they did. Deactivating someone still invited cancels the invitation.
 */
export async function deactivateUser(
  deps: AdminDeps,
  actorId: string,
  userId: string,
  request?: FastifyRequest,
) {
  return deps.db.transaction(async (tx) => {
    const user = await findUser(tx, userId);
    if (user.status === "deactivated") return user;
    if (user.role === "admin" && user.status === "active") await assertNotLastAdmin(tx, userId);

    const now = deps.clock.now();
    const [updated] = await tx
      .update(users)
      .set({ status: "deactivated", deactivatedAt: now, updatedAt: now })
      .where(eq(users.id, userId))
      .returning();
    const sessionsEnded = await signOutEverywhere(tx, userId, now);
    // FR-AUTH-011 (CR-006): their viewing requests are cancelled; their approved viewings to come are flagged for
    // an Admin to reassign (Home lists them).
    const viewings = await onAgentDeactivated(tx, userId, now);
    await audit(tx, {
      action: "user.deactivated",
      userId: actorId,
      entityType: "user",
      entityId: userId,
      details: { previousStatus: user.status, sessionsEnded, viewings },
      request,
    });
    return updated ?? user;
  });
}

/**
 * Lets a deactivated user back in. Someone who never finished their invitation goes back to "invited" (the
 * Admin sends a new invitation); everyone else becomes active and signs in as usual.
 */
export async function reactivateUser(
  deps: AdminDeps,
  actorId: string,
  userId: string,
  request?: FastifyRequest,
) {
  return deps.db.transaction(async (tx) => {
    const user = await findUser(tx, userId);
    if (user.status !== "deactivated") return user;
    const status = user.passwordHash ? "active" : "invited";
    const [updated] = await tx
      .update(users)
      .set({ status, deactivatedAt: null, failedLogins: 0, lockedUntil: null, updatedAt: deps.clock.now() })
      .where(eq(users.id, userId))
      .returning();
    // FR-AUTH-011: back again, so their viewings to come no longer wait for someone else.
    const viewingsBack = status === "active" ? await onUserReactivated(tx, userId, deps.clock.now()) : 0;
    await audit(tx, {
      action: "user.reactivated",
      userId: actorId,
      entityType: "user",
      entityId: userId,
      details: { status, viewingsBack },
      request,
    });
    return updated ?? user;
  });
}

/**
 * FR-AUTH-013: for a lost phone. The 2FA secret and the unused recovery codes stop working, the user is
 * signed out everywhere, and their next sign-in (with password) leads straight to setting up 2FA again.
 */
export async function resetTotp(deps: AdminDeps, actorId: string, userId: string, request?: FastifyRequest) {
  return deps.db.transaction(async (tx) => {
    const user = await findUser(tx, userId);
    if (user.status !== "active") throw new AppError(409, "USER_NOT_ACTIVE", "errors.users.notActive");

    const now = deps.clock.now();
    const [updated] = await tx
      .update(users)
      .set({ totpSecretEnc: null, totpEnrolledAt: null, updatedAt: now })
      .where(eq(users.id, userId))
      .returning();
    // Kept, not deleted, so the history stays complete; marked used so none of them works any more.
    await tx
      .update(recoveryCodes)
      .set({ usedAt: now })
      .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
    const sessionsEnded = await signOutEverywhere(tx, userId, now);
    await audit(tx, {
      action: "user.totp_reset",
      userId: actorId,
      entityType: "user",
      entityId: userId,
      details: { sessionsEnded },
      request,
    });
    return updated ?? user;
  });
}

/** FR-AUTH-009: a user's active sessions, newest activity first. `current` marks the Admin's own session. */
export async function listSessions(deps: AdminDeps, userId: string, currentSessionId?: string) {
  await findUser(deps.db, userId);
  const rows = await deps.db
    .select({
      id: sessions.id,
      userAgent: sessions.userAgent,
      ip: sessions.ip,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), activeSession(deps.clock)))
    .orderBy(desc(sessions.lastSeenAt));
  return rows.map((r) => ({ ...r, current: r.id === currentSessionId }));
}

/** FR-AUTH-009: end one session. That device's next request goes to the sign-in page; others keep working. */
export async function revokeSession(
  deps: AdminDeps,
  actorId: string,
  sessionId: string,
  request?: FastifyRequest,
) {
  const [ended] = await deps.db
    .update(sessions)
    .set({ revokedAt: deps.clock.now() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id, userId: sessions.userId });
  if (!ended) throw notFound();
  await audit(deps.db, {
    action: "session.revoked",
    userId: actorId,
    entityType: "user",
    entityId: ended.userId,
    details: { sessionId },
    request,
  });
}
