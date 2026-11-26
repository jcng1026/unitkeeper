import { type IsoDate, type RentStatus, addDays } from "./dates.ts";

/** FR-NOT-002: the rent reminders, by when they are sent. */
export type RentReminderKind = "rent_d7" | "rent_due" | "rent_overdue";

/**
 * FR-NOT-002/003, BR-02/03: which rent reminder (if any) a month gets today. `leadDays` before the due date
 * ("rent_d7"), on the due date ("rent_due"), then every day after it while still owed ("rent_overdue"). A month
 * entered late, after its lead date had passed (FR-NOT-003), gets its early reminder on the first run that sees
 * it. Nothing for a month that is paid or cancelled, nor once the tenancy has ended or the renter has moved out
 * (BR-03: `stopFrom` is the first day without reminders).
 */
export function rentReminderKind(
  month: { dueDate: IsoDate; status: RentStatus },
  today: IsoDate,
  options: { leadDays?: number; earlyReminderSent?: boolean; stopFrom?: IsoDate | null } = {},
): RentReminderKind | null {
  const { leadDays = 7, earlyReminderSent = false, stopFrom = null } = options;
  if (month.status === "paid" || month.status === "cancelled") return null;
  if (stopFrom && today >= stopFrom) return null;
  if (today > month.dueDate) return "rent_overdue";
  if (today === month.dueDate) return "rent_due";
  const early = addDays(month.dueDate, -leadDays);
  if (today === early) return "rent_d7";
  if (today > early && !earlyReminderSent) return "rent_d7"; // entered late (FR-NOT-003)
  return null;
}

/**
 * BR-03: the first day a tenancy's rent is no longer chased: the day after its end date, or the move-out day
 * (the renter has left), whichever comes first.
 */
export const remindersStopFrom = (tenancy: { endDate: IsoDate; moveOutDate: IsoDate | null }): IsoDate => {
  const afterEnd = addDays(tenancy.endDate, 1);
  return tenancy.moveOutDate && tenancy.moveOutDate < afterEnd ? tenancy.moveOutDate : afterEnd;
};
