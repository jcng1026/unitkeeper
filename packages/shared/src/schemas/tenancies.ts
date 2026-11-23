import { z } from "zod";
import { type IsoDate } from "../rules/dates.ts";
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
});
export type TenancyInput = z.infer<typeof TenancyInput>;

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
