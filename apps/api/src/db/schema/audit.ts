import { index, inet, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users.ts";

// Append-only audit log (FR-AUD-001…004). Immutability is enforced in the database by migration 0003:
// a trigger blocks UPDATE/DELETE/TRUNCATE and the app role has no UPDATE/DELETE grant.
export const auditEntries = pgTable(
  "audit_entries",
  {
    id: uuid("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    userId: uuid("user_id").references(() => users.id), // NULL = system or anonymous
    action: text("action").notNull(), // e.g. user.invited, auth.login_failed, access.denied
    entityType: text("entity_type"),
    entityId: uuid("entity_id"),
    details: jsonb("details"),
    ip: inet("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [
    index("audit_at_idx").on(t.at.desc()),
    index("audit_entity_idx").on(t.entityType, t.entityId),
    index("audit_user_idx").on(t.userId, t.at.desc()),
  ],
);
