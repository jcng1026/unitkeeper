import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (settings). FR-SET-001/002.

/**
 * US-34: one row per business setting an Admin has changed (run_time, rent_lead_days, renewal_lead_days,
 * retention_years). A setting with no row has its default (DEFAULT_SETTINGS in packages/shared).
 */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
