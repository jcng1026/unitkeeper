import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import { notifications, users } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";

// US-26 Notification centre (FR-NOT-014): every user's own notifications, read or unread. The reminder run
// (US-22, US-24) and viewings (Sprint 5) create them with notify().

export interface NotificationDeps {
  db: Db;
  clock: Clock;
}

type Writer = Pick<Db, "insert" | "select">;

/** How many the list returns at a time, newest first; `before` (the last one shown) pages further back. */
export const PAGE_SIZE = 30;

export interface NewNotification {
  kind: string;
  subjectId: string | null;
  /** The day it is for (Malaysia): with kind, subject and user, what makes it unique (FR-NOT-013). */
  forDate: string;
  /** The message's values: property, unit, amount, dates. Never renter personal data (FR-NOT-009). */
  params: Record<string, string | number | null>;
  link: string | null;
}

/**
 * Notifies each of these users (FR-NOT-004: one each). One per kind, subject, user and day (FR-NOT-013): a second
 * call for the same day adds nothing. Returns the ones actually created, so their deliveries (US-22) go once.
 */
export async function notify(db: Writer, userIds: string[], n: NewNotification) {
  if (userIds.length === 0) return [];
  return db
    .insert(notifications)
    .values(userIds.map((userId) => ({ id: newId(), userId, ...n })))
    .onConflictDoNothing({
      target: [notifications.kind, notifications.subjectId, notifications.userId, notifications.forDate],
    })
    .returning({ id: notifications.id, userId: notifications.userId });
}

/** FR-NOT-004 (CR-006): the active Admins, who get rent and renewal reminders. */
export async function activeAdmins(db: Pick<Db, "select">) {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.status, "active")));
  return rows.map((r) => r.id);
}

const columns = {
  id: notifications.id,
  kind: notifications.kind,
  subjectId: notifications.subjectId,
  forDate: notifications.forDate,
  params: notifications.params,
  link: notifications.link,
  createdAt: notifications.createdAt,
  readAt: notifications.readAt,
};

/** FR-NOT-014: this user's notifications, newest first (only unread ones if asked), a page at a time. */
export async function listNotifications(
  deps: NotificationDeps,
  userId: string,
  options: { unread?: boolean; before?: { at: Date; id: string } } = {},
) {
  const rows = await deps.db
    .select(columns)
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        options.unread ? isNull(notifications.readAt) : undefined,
        // By time and id together: notifications made in one transaction share their time, and none may be
        // skipped or shown twice at a page's edge.
        options.before
          ? // At millisecond precision, like the times the API hands out (the database keeps microseconds).
            sql`(date_trunc('milliseconds', ${notifications.createdAt}), ${notifications.id}) < (${options.before.at.toISOString()}::timestamptz, ${options.before.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(sql`date_trunc('milliseconds', ${notifications.createdAt})`), desc(notifications.id))
    .limit(PAGE_SIZE + 1);
  return { notifications: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

/** The badge: how many of this user's notifications are unread. */
export async function unreadCount(deps: NotificationDeps, userId: string) {
  const [row] = await deps.db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return row?.n ?? 0;
}

/** Marks one of this user's notifications read (already read: unchanged). Someone else's is "not found". */
export async function markRead(deps: NotificationDeps, userId: string, id: string) {
  const [own] = await deps.db
    .select({ id: notifications.id, readAt: notifications.readAt })
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId)));
  if (!own) throw notFound();
  if (!own.readAt) {
    await deps.db.update(notifications).set({ readAt: deps.clock.now() }).where(eq(notifications.id, id));
  }
  const [row] = await deps.db.select(columns).from(notifications).where(eq(notifications.id, id));
  return row;
}

/** Marks all of this user's unread notifications read; returns how many changed. */
export async function markAllRead(deps: NotificationDeps, userId: string) {
  const changed = await deps.db
    .update(notifications)
    .set({ readAt: deps.clock.now() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  return changed.length;
}
