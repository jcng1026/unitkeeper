import { sql } from "drizzle-orm";
import {
  date,
  index,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (notifications, notification_deliveries, daily_runs). FR-NOT-008 to -014.

const tsz = (name: string) => timestamp(name, { withTimezone: true });

/**
 * FR-NOT-014: one in-app notification for one user. The message is drawn from `kind` and `params` in the reader's
 * language (FR-NOT-009: `params` never holds renter personal data). FR-NOT-013: one per kind, subject, user and
 * day, enforced here, so a reminder run that repeats (a restart) never notifies twice.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    // rent_d7 | rent_due | rent_overdue | renewal | viewing_* | digest
    kind: text("kind").notNull(),
    // The rent month, tenancy or viewing it is about.
    subjectId: uuid("subject_id"),
    forDate: date("for_date", { mode: "string" }).notNull(),
    params: jsonb("params").$type<Record<string, string | number | null>>().notNull(),
    // Where it opens in the app, e.g. /tenancies/<id>.
    link: text("link"),
    createdAt: tsz("created_at").notNull().defaultNow(),
    readAt: tsz("read_at"),
  },
  (t) => [
    unique("notifications_once").on(t.kind, t.subjectId, t.userId, t.forDate).nullsNotDistinct(),
    index("notifications_user_unread")
      .on(t.userId, t.createdAt.desc())
      .where(sql`${t.readAt} IS NULL`),
    index("notifications_user").on(t.userId, t.createdAt.desc()),
  ],
);

export const channel = pgEnum("channel", ["email", "whatsapp"]);
export const deliveryStatus = pgEnum("delivery_status", ["pending", "sent", "failed"]);

/**
 * FR-NOT-008/012/013: a notification sent out on one channel. One per notification and channel, so a retried run
 * never sends twice. Tried up to 3 times; then `failed`, which Admins see as a delivery problem.
 */
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").primaryKey(),
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id),
    channel: channel("channel").notNull(),
    status: deliveryStatus("status").notNull().default("pending"),
    attempts: smallint("attempts").notNull().default(0),
    lastError: text("last_error"),
    sentAt: tsz("sent_at"),
  },
  (t) => [
    unique("deliveries_once").on(t.notificationId, t.channel),
    index("deliveries_open")
      .on(t.status)
      .where(sql`${t.status} <> 'sent'`),
  ],
);

/** FR-NOT-001/013: one row per Malaysian day the reminder run finished, so it completes once a day. */
export const dailyRuns = pgTable("daily_runs", {
  runDate: date("run_date", { mode: "string" }).primaryKey(),
  startedAt: tsz("started_at").notNull().defaultNow(),
  finishedAt: tsz("finished_at"),
  stats: jsonb("stats").$type<Record<string, number>>(),
});
