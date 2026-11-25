import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { files } from "./files.ts";
import { rentPeriods } from "./tenancies.ts";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (payments). FR-RENT-003 to -006, FR-DOC-014.

const tsz = (name: string) => timestamp(name, { withTimezone: true });

export const paymentMethod = pgEnum("payment_method", [
  "cash",
  "bank_transfer",
  "duitnow_qr",
  "cheque",
  "other",
]);

/**
 * FR-RENT-003/004/006: money received for one rent month; several per month (part payments). Never deleted: a
 * payment entered in error is voided with a reason and leaves every total. The receipt photo is optional.
 */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey(),
    rentPeriodId: uuid("rent_period_id")
      .notNull()
      .references(() => rentPeriods.id),
    amountSen: integer("amount_sen").notNull(),
    // The API refuses dates after today in Malaysia.
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    method: paymentMethod("method").notNull(),
    methodNote: text("method_note"),
    reference: text("reference"),
    receiptFileId: uuid("receipt_file_id").references(() => files.id),
    // api.md §1: a phone retrying the same submit on a bad connection gets the first payment back, not a second.
    idempotencyKey: text("idempotency_key"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    createdAt: tsz("created_at").notNull().defaultNow(),
    voidedAt: tsz("voided_at"),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
  },
  (t) => [
    check("payments_amount_positive", sql`${t.amountSen} > 0`),
    check("payments_other_has_note", sql`${t.method} <> 'other' OR ${t.methodNote} IS NOT NULL`),
    check("payments_void_has_reason", sql`(${t.voidedAt} IS NULL) = (${t.voidReason} IS NULL)`),
    unique("payments_idempotency_key").on(t.idempotencyKey),
    index("payments_period")
      .on(t.rentPeriodId)
      .where(sql`${t.voidedAt} IS NULL`),
  ],
);
