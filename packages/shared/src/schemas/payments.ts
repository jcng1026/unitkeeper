import { z } from "zod";
import { type IsoDate, type RentStatus, daysBetween, rentStatus } from "../rules/dates.ts";
import { optionalText } from "./properties.ts";

/** FR-RENT-003: how rent was paid (database enum payment_method). */
export const PAYMENT_METHODS = ["cash", "bank_transfer", "duitnow_qr", "cheque", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * FR-RENT-003/004: a payment against one rent month. Money in sen. The date paid can't be in the future (checked
 * by the API against today in Malaysia). "Other" needs a note saying what it was. A payment over what is still
 * owed needs `confirmOverpayment: true` (FR-RENT-004: warn, then allow).
 */
export const PaymentInput = z
  .strictObject({
    amountSen: z.number().int().min(1).max(100_000_000),
    paidOn: z.iso.date(),
    method: z.enum(PAYMENT_METHODS),
    methodNote: optionalText(200),
    reference: optionalText(100),
    confirmOverpayment: z.boolean().optional(),
  })
  .refine((p) => p.method !== "other" || !!p.methodNote, {
    path: ["methodNote"],
    message: "required",
  });
export type PaymentInput = z.infer<typeof PaymentInput>;

/** FR-RENT-006: a payment entered in error is voided, never deleted, with the reason. */
export const PaymentVoid = z.strictObject({ reason: z.string().trim().min(1).max(200) });
export type PaymentVoid = z.infer<typeof PaymentVoid>;

/** FR-RENT-005/007: one rent month as people read it. */
export interface RentMonthState {
  status: RentStatus;
  paidSen: number;
  /** Still owed (0 once paid, cancelled or paid before UnitKeeper). */
  remainingSen: number;
  /** Days past the due date while overdue (FR-RENT-007); otherwise 0. */
  daysOverdue: number;
}

/**
 * FR-RENT-005/007: a rent month's status, what has been paid and is still owed, and how many days overdue. The
 * one rule, used by the API and by the web app's preview while a payment is typed (TC-RENT-005.11). `paidSen` is
 * the sum of the month's payments that aren't voided.
 */
export function rentMonthState(
  month: { dueDate: IsoDate; amountSen: number; paidSen: number; migrated?: boolean; cancelled?: boolean },
  today: IsoDate,
  leadDays = 7,
): RentMonthState {
  const status = rentStatus({
    dueDate: month.dueDate,
    amountSen: month.amountSen,
    paidSen: month.paidSen,
    today,
    leadDays,
    migrated: month.migrated,
    cancelled: month.cancelled,
  });
  const owes = status !== "paid" && status !== "cancelled";
  return {
    status,
    paidSen: month.paidSen,
    remainingSen: owes ? Math.max(0, month.amountSen - month.paidSen) : 0,
    daysOverdue: status === "overdue" ? daysBetween(month.dueDate, today) : 0,
  };
}
