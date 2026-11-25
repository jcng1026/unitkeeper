import { sql } from "drizzle-orm";
import { date, index, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (notifications). FR-NOT-013/014. Deliveries by email join with US-22.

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
