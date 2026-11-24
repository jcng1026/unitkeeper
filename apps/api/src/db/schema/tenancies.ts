import { sql } from "drizzle-orm";
import {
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
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { units } from "./properties.ts";
import { renters } from "./renters.ts";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (tenancies, rent_periods, rent_amendments, deposits). Payments arrive with
// their story (US-20). The overlap rule (FR-TEN-003) is an EXCLUDE constraint, which
// Drizzle can't describe: it is written by hand in migration 0011.

const tsz = (name: string) => timestamp(name, { withTimezone: true });
const day = (name: string) => date(name, { mode: "string" });

/** FR-TEN-001/002: one renter in one unit for a period. Money in sen (ADR-007). */
export const tenancies = pgTable(
  "tenancies",
  {
    id: uuid("id").primaryKey(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    renterId: uuid("renter_id")
      .notNull()
      .references(() => renters.id),
    startDate: day("start_date").notNull(),
    durationMonths: smallint("duration_months").notNull(),
    // FR-TEN-002: end = start + duration months − 1 day. Generated, so it can never disagree with the start date.
    endDate: day("end_date").generatedAlwaysAs(
      sql`(start_date + make_interval(months => duration_months::int) - interval '1 day')::date`,
    ),
    // FR-RENT-002: the day of the month every due date comes from.
    anchorDay: smallint("anchor_day").generatedAlwaysAs(sql`EXTRACT(DAY FROM start_date)::smallint`),
    initialRentSen: integer("initial_rent_sen").notNull(),
    occupantsNote: text("occupants_note"),
    notes: text("notes"),
    paidUpTo: day("paid_up_to"),
    renewedFromId: uuid("renewed_from_id").unique(),
    moveOutDate: day("move_out_date"),
    closedBy: uuid("closed_by").references(() => users.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: tsz("created_at").notNull().defaultNow(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
    deletedAt: tsz("deleted_at"),
  },
  (t) => [
    check("tenancies_duration_1_to_120", sql`${t.durationMonths} BETWEEN 1 AND 120`),
    check("tenancies_rent_positive", sql`${t.initialRentSen} > 0`),
    check(
      "tenancies_move_out_after_start",
      sql`${t.moveOutDate} IS NULL OR ${t.moveOutDate} >= ${t.startDate}`,
    ),
    index("tenancies_unit").on(t.unitId),
    index("tenancies_renter").on(t.renterId),
  ],
);

/** FR-RENT-001: one row per month of a tenancy, generated when it is saved. */
export const rentPeriods = pgTable(
  "rent_periods",
  {
    id: uuid("id").primaryKey(),
    tenancyId: uuid("tenancy_id")
      .notNull()
      .references(() => tenancies.id),
    periodNo: smallint("period_no").notNull(),
    dueDate: day("due_date").notNull(),
    amountSen: integer("amount_sen").notNull(),
    isMigrated: boolean("is_migrated").notNull().default(false),
    cancelledAt: tsz("cancelled_at"),
  },
  (t) => [
    check("rent_periods_period_no_positive", sql`${t.periodNo} >= 1`),
    check("rent_periods_amount_positive", sql`${t.amountSen} > 0`),
    unique("rent_periods_tenancy_period").on(t.tenancyId, t.periodNo),
    index("rent_periods_due_open")
      .on(t.dueDate)
      .where(sql`${t.cancelledAt} IS NULL AND NOT ${t.isMigrated}`),
  ],
);

/** FR-TEN-009: a new monthly rent from one rent period of a tenancy onwards. One per starting month. */
export const rentAmendments = pgTable(
  "rent_amendments",
  {
    id: uuid("id").primaryKey(),
    tenancyId: uuid("tenancy_id")
      .notNull()
      .references(() => tenancies.id),
    effectivePeriodNo: smallint("effective_period_no").notNull(),
    monthlyRentSen: integer("monthly_rent_sen").notNull(),
    reason: text("reason"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: tsz("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("rent_amendments_period_positive", sql`${t.effectivePeriodNo} >= 1`),
    check("rent_amendments_rent_positive", sql`${t.monthlyRentSen} > 0`),
    unique("rent_amendments_tenancy_period").on(t.tenancyId, t.effectivePeriodNo),
  ],
);

export const depositType = pgEnum("deposit_type", ["security", "utility", "booking", "other"]);

/**
 * FR-TEN-010: deposits received for a tenancy and, at move-out, what was refunded. Recorded, never calculated: no
 * totals, balances or deductions anywhere (BR-09).
 */
export const deposits = pgTable(
  "deposits",
  {
    id: uuid("id").primaryKey(),
    tenancyId: uuid("tenancy_id")
      .notNull()
      .references(() => tenancies.id),
    type: depositType("type").notNull(),
    amountReceivedSen: integer("amount_received_sen").notNull(),
    receivedOn: day("received_on"),
    note: text("note"),
    refundedAmountSen: integer("refunded_amount_sen"),
    refundedOn: day("refunded_on"),
    refundNote: text("refund_note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: tsz("created_at").notNull().defaultNow(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("deposits_received_not_negative", sql`${t.amountReceivedSen} >= 0`),
    check("deposits_refunded_not_negative", sql`${t.refundedAmountSen} >= 0`),
    // A refund date or note belongs to a refund: the amount comes first (0 if nothing was refunded).
    check(
      "deposits_refund_has_amount",
      sql`${t.refundedAmountSen} IS NOT NULL OR (${t.refundedOn} IS NULL AND ${t.refundNote} IS NULL)`,
    ),
    index("deposits_tenancy").on(t.tenancyId),
  ],
);
