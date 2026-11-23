/**
 * Rent date rules (SRS FR-RENT-002, FR-TEN-002, FR-RENT-005).
 *
 * Dates are calendar dates as ISO strings ("2027-03-15"), never Date objects, so nothing here depends on the
 * time zone of the machine running it. "Today" is always passed in by the caller (Malaysia time), which also
 * lets tests move the clock (test plan §4).
 */

export type IsoDate = string;

interface Ymd {
  y: number;
  m: number; // 1–12
  d: number;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function parse(iso: IsoDate): Ymd {
  const match = ISO.exec(iso);
  if (!match) throw new RangeError(`Not an ISO date: ${iso}`);
  const [, y, m, d] = match;
  return { y: Number(y), m: Number(m), d: Number(d) };
}

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = ({ y, m, d }: Ymd): IsoDate => `${y}-${pad(m)}-${pad(d)}`;

/** Number of days in a month (m is 1–12). Handles leap years. */
export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Due date for an anchor day in a month, clamped to the month's last day (FR-RENT-002). */
export function dueDateFor(anchorDay: number, y: number, m: number): IsoDate {
  return toIso({ y, m, d: Math.min(anchorDay, daysInMonth(y, m)) });
}

/** Adds whole months, clamping the day to the target month's length (matches Postgres interval maths). */
export function addMonths(iso: IsoDate, months: number): IsoDate {
  const { y, m, d } = parse(iso);
  const index = m - 1 + months;
  const year = y + Math.floor(index / 12);
  const month = (((index % 12) + 12) % 12) + 1;
  return toIso({ y: year, m: month, d: Math.min(d, daysInMonth(year, month)) });
}

export function addDays(iso: IsoDate, days: number): IsoDate {
  const { y, m, d } = parse(iso);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Whole days from a to b (b − a). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  const da = parse(a);
  const db = parse(b);
  return Math.round((Date.UTC(db.y, db.m - 1, db.d) - Date.UTC(da.y, da.m - 1, da.d)) / 86_400_000);
}

/** Tenancy end date = start + duration months − 1 day (FR-TEN-002). */
export function endDate(start: IsoDate, durationMonths: number): IsoDate {
  return addDays(addMonths(start, durationMonths), -1);
}

export interface RentPeriodDate {
  periodNo: number;
  dueDate: IsoDate;
}

/** One rent period per month; every due date comes from the start date's day, which never drifts. */
export function rentPeriods(start: IsoDate, durationMonths: number): RentPeriodDate[] {
  const { y, m, d: anchor } = parse(start);
  return Array.from({ length: durationMonths }, (_, i) => {
    const index = m - 1 + i;
    return { periodNo: i + 1, dueDate: dueDateFor(anchor, y + Math.floor(index / 12), (index % 12) + 1) };
  });
}

export type RentStatus = "upcoming" | "due" | "partial" | "overdue" | "paid" | "cancelled";

export interface RentStatusInput {
  dueDate: IsoDate;
  amountSen: number;
  paidSen: number;
  today: IsoDate;
  leadDays?: number;
  cancelled?: boolean;
  migrated?: boolean;
}

/** Rent status, in the precedence order of FR-RENT-005. */
export function rentStatus(input: RentStatusInput): RentStatus {
  const { dueDate, amountSen, paidSen, today, leadDays = 7 } = input;
  if (input.cancelled) return "cancelled";
  if (input.migrated || paidSen >= amountSen) return "paid";
  if (today > dueDate) return "overdue";
  if (paidSen > 0) return "partial";
  if (today >= addDays(dueDate, -leadDays)) return "due";
  return "upcoming";
}

const malaysiaDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" });

/**
 * The business date in Malaysia at a moment (database design: `uk_today()`). The server runs in UTC, so at
 * 07:30 in Kuala Lumpur it is still yesterday there; every "today" in the rules comes from this.
 */
export const businessDate = (at: Date): IsoDate => malaysiaDate.format(at);
