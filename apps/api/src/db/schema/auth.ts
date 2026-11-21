import { customType, index, inet, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (invitations, sessions). Tokens are never stored: only their SHA-256.

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const tsz = (name: string) => timestamp(name, { withTimezone: true });

export const invitations = pgTable("invitations", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: bytea("token_hash").notNull().unique(),
  // NULL only for the very first Admin, created by the create-admin command (no inviter exists yet).
  invitedBy: uuid("invited_by").references(() => users.id),
  expiresAt: tsz("expires_at").notNull(),
  usedAt: tsz("used_at"),
  createdAt: tsz("created_at").notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: bytea("token_hash").notNull().unique(),
    csrfToken: text("csrf_token").notNull(),
    userAgent: text("user_agent"),
    ip: inet("ip"),
    createdAt: tsz("created_at").notNull().defaultNow(),
    lastSeenAt: tsz("last_seen_at").notNull().defaultNow(),
    revokedAt: tsz("revoked_at"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);
