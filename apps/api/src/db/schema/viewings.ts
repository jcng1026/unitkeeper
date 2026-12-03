import { VIEWING_STATUSES } from "@unitkeeper/shared";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { units } from "./properties.ts";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (prospects, viewings). FR-VIEW-*, CR-006.

const tsz = (name: string) => timestamp(name, { withTimezone: true });

export const viewingStatus = pgEnum("viewing_status", VIEWING_STATUSES);

/**
 * FR-VIEW-002: the person who comes to see a unit. Prospects never log in. Only Admins and the viewing's assigned
 * and attending persons see their contact (FR-ACL-003).
 */
export const prospects = pgTable(
  "prospects",
  {
    id: uuid("id").primaryKey(),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    preferredMoveIn: date("preferred_move_in", { mode: "string" }),
    budgetSen: integer("budget_sen"),
    occupants: smallint("occupants"),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: tsz("created_at").notNull().defaultNow(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("prospects_budget", sql`${t.budgetSen} IS NULL OR ${t.budgetSen} >= 0`),
    check("prospects_occupants", sql`${t.occupants} IS NULL OR ${t.occupants} >= 1`),
  ],
);

/**
 * FR-VIEW-001 to -017: one viewing of one unit by one prospect. The assigned person is responsible for it (shown
 * in red), the attending person goes (blue); often the same person (FR-VIEW-003/004, US-28).
 */
export const viewings = pgTable(
  "viewings",
  {
    id: uuid("id").primaryKey(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    prospectId: uuid("prospect_id")
      .notNull()
      .references(() => prospects.id),
    startsAt: tsz("starts_at").notNull(),
    durationMin: smallint("duration_min").notNull().default(30),
    assignedUserId: uuid("assigned_user_id")
      .notNull()
      .references(() => users.id),
    attendingUserId: uuid("attending_user_id")
      .notNull()
      .references(() => users.id),
    status: viewingStatus("status").notNull().default("scheduled"),
    // The Admin who approved or declined it, and the reason given when declining (FR-VIEW-012/013).
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: tsz("decided_at"),
    decisionReason: text("decision_reason"),
    // FR-VIEW-015 (PR 4): a new time or a handover, as a request that replaces this one once approved.
    replacesId: uuid("replaces_id").references((): AnyPgColumn => viewings.id),
    // FR-VIEW-015: what such a request asks for: "move" (a new time) or "handover" (an Admin chooses who attends).
    changeKind: text("change_kind"),
    // FR-VIEW-017 (PR 4): the unit stopped being available after this was booked.
    unitUnavailable: boolean("unit_unavailable").notNull().default(false),
    notes: text("notes"),
    duplicatedFromId: uuid("duplicated_from_id").references((): AnyPgColumn => viewings.id),
    // FR-AUTH-011 (PR 4): its Agent was deactivated.
    needsReassignment: boolean("needs_reassignment").notNull().default(false),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: tsz("created_at").notNull().defaultNow(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("viewings_duration", sql`${t.durationMin} BETWEEN 15 AND 240 AND ${t.durationMin} % 15 = 0`),
    index("viewings_unit_time").on(t.unitId, t.startsAt),
    index("viewings_attending_time").on(t.attendingUserId, t.startsAt),
    index("viewings_assigned_time").on(t.assignedUserId, t.startsAt),
    index("viewings_open")
      .on(t.startsAt)
      .where(sql`${t.status} = 'requested'`),
  ],
);
