import { z } from "zod";
import { type IsoDate, rentPeriods } from "../rules/dates.ts";
import { optionalText } from "./properties.ts";

/** A calendar date as the forms and API send it: "2027-01-15". */
const isoDate = z.iso.date();

/** FR-TEN-001: a new tenancy. Money in sen (RM 1,800.00 = 180000). Strict: unknown fields are refused. */
export const TenancyInput = z.strictObject({
  unitId: z.uuid(),
  renterId: z.uuid(),
  startDate: isoDate,
  durationMonths: z.number().int().min(1).max(120),
  monthlyRentSen: z.number().int().min(1).max(100_000_000),
  occupantsNote: optionalText(500),
  notes: optionalText(2000),
  /**
   * FR-TEN-005, existing tenants: the last month whose rent was paid before UnitKeeper ("2026-11"), or null for
   * "nothing paid yet". Required when the tenancy started before today; see paidUpToProblem().
   */
  paidUpTo: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .nullable()
    .optional(),
});
export type TenancyInput = z.infer<typeof TenancyInput>;

/**
 * FR-TEN-005: what is wrong with the "rent paid up to" answer, or null. A tenancy that started before today must
 * say how far rent was paid (a month, or null for nothing); one starting today or later must not. The month must
 * be one with rent due in this tenancy (it may be ahead of today: rent paid in advance).
 */
export function paidUpToProblem(
  t: Pick<TenancyInput, "startDate" | "durationMonths" | "paidUpTo">,
  today: IsoDate,
): "required" | "not_allowed" | "outside" | null {
  if (t.startDate < today) {
    if (t.paidUpTo === undefined) return "required";
  } else if (t.paidUpTo != null) {
    return "not_allowed";
  }
  if (t.paidUpTo == null) return null;
  const first = t.startDate.slice(0, 7);
  // The month of the last rent due, not of the end date: 10/06/2026 for 12 months ends 09/06/2027, last due May.
  const last = (rentPeriods(t.startDate, t.durationMonths).at(-1)?.dueDate ?? t.startDate).slice(0, 7);
  return t.paidUpTo < first || t.paidUpTo > last ? "outside" : null;
}

/** FR-TEN-005: a rent period counts as paid before UnitKeeper (migrated) if it is due in or before that month. */
export const isMigrated = (dueDate: IsoDate, paidUpTo: string | null | undefined) =>
  paidUpTo != null && dueDate.slice(0, 7) <= paidUpTo;

export type TenancyStatus = "upcoming" | "active" | "expired" | "closed";

/**
 * FR-TEN-004, derived, never stored: Closed once a move-out is recorded; otherwise Upcoming before the start,
 * Expired after the end, Active in between. `today` is the business date in Malaysia.
 */
export function tenancyStatus(
  t: { startDate: IsoDate; endDate: IsoDate; moveOutDate: IsoDate | null },
  today: IsoDate,
): TenancyStatus {
  if (t.moveOutDate) return "closed";
  if (t.startDate > today) return "upcoming";
  if (t.endDate < today) return "expired";
  return "active";
}

/** FR-TEN-006: closing a tenancy. The move-out date is the day the renter leaves (on or after the start). */
export const TenancyClose = z.strictObject({ moveOutDate: isoDate });
export type TenancyClose = z.infer<typeof TenancyClose>;

/**
 * FR-TEN-008: a renewal starts the day after the current end date, for the same renter and unit. Like any
 * tenancy, one that would start before today needs "rent paid up to" (FR-TEN-005).
 */
export const TenancyRenew = z.strictObject({
  durationMonths: z.number().int().min(1).max(120),
  monthlyRentSen: z.number().int().min(1).max(100_000_000),
  paidUpTo: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .nullable()
    .optional(),
});
export type TenancyRenew = z.infer<typeof TenancyRenew>;

/** FR-TEN-009: a new monthly rent from one month (rent period number) of the tenancy onwards. */
export const RentAmendmentInput = z.strictObject({
  effectivePeriodNo: z.number().int().min(1).max(120),
  monthlyRentSen: z.number().int().min(1).max(100_000_000),
  reason: optionalText(200),
});
export type RentAmendmentInput = z.infer<typeof RentAmendmentInput>;

/**
 * FR-TEN-009: each month's rent with the amendments applied. A month uses the latest amendment that starts at or
 * before it, else the initial rent, so a later change never overwrites an earlier one's months, whatever order
 * they were entered in.
 */
export function rentForPeriod(
  periodNo: number,
  initialRentSen: number,
  amendments: { effectivePeriodNo: number; monthlyRentSen: number }[],
): number {
  const applicable = amendments
    .filter((a) => a.effectivePeriodNo <= periodNo)
    .sort((a, b) => b.effectivePeriodNo - a.effectivePeriodNo)[0];
  return applicable?.monthlyRentSen ?? initialRentSen;
}

export const DEPOSIT_TYPES = ["security", "utility", "booking", "other"] as const;
export type DepositType = (typeof DEPOSIT_TYPES)[number];

/** Money in sen that may be 0 (a deposit refunded with nothing left, BR-09). */
const senOrZero = z.number().int().min(0).max(100_000_000);

/**
 * FR-TEN-010: one deposit entry, as added or edited: what was received and, at move-out, what was refunded. Only
 * recorded: nothing is added up or deducted (BR-09). A refund date or note needs the refunded amount (0 for none).
 */
export const DepositInput = z
  .strictObject({
    type: z.enum(DEPOSIT_TYPES),
    amountReceivedSen: senOrZero,
    receivedOn: isoDate.nullable().optional(),
    note: optionalText(500),
    refundedAmountSen: senOrZero.nullable().optional(),
    refundedOn: isoDate.nullable().optional(),
    refundNote: optionalText(500),
  })
  .refine((d) => d.refundedAmountSen != null || (d.refundedOn == null && d.refundNote == null), {
    path: ["refundedAmountSen"],
    message: "required",
  });
export type DepositInput = z.input<typeof DepositInput>;
export type DepositData = z.output<typeof DepositInput>;
