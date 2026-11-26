import fc from "fast-check";
import { expect, test } from "vitest";
import { addDays, daysInMonth } from "./dates.ts";
import { rentReminderKind, remindersStopFrom } from "./reminders.ts";

// FR-NOT-002/003, BR-02/03 (TC-NOT-002): which reminder a month gets, over thousands of months and days.

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = fc
  .record({
    y: fc.integer({ min: 2025, max: 2032 }),
    m: fc.integer({ min: 1, max: 12 }),
    d: fc.integer({ min: 1, max: 31 }),
  })
  .map(({ y, m, d }) => `${y}-${pad(m)}-${pad(Math.min(d, daysInMonth(y, m)))}`);
// Days around the due date, weighted to where the answer changes: −8, −7, −6, −1, 0, +1.
const offset = fc.oneof(fc.integer({ min: -40, max: 40 }), fc.constantFrom(-8, -7, -6, -1, 0, 1));
const owed = fc.constantFrom("upcoming", "due", "partial", "overdue") as fc.Arbitrary<
  "upcoming" | "due" | "partial" | "overdue"
>;

test("TC-NOT-002.1 BR-02 an owed month: early reminder 7 days before, one on the due date, then every day after", () => {
  fc.assert(
    fc.property(isoDate, offset, owed, (due, days, status) => {
      const today = addDays(due, days);
      const kind = rentReminderKind({ dueDate: due, status }, today, {
        earlyReminderSent: days !== -7 && days < 0,
      });
      const expected = days > 0 ? "rent_overdue" : days === 0 ? "rent_due" : days === -7 ? "rent_d7" : null;
      expect(kind).toBe(expected);
    }),
    { numRuns: 3000 },
  );
});

test("TC-NOT-003.1 a month entered after its early-reminder day gets it on the first run, once", () => {
  fc.assert(
    fc.property(isoDate, fc.integer({ min: -6, max: -1 }), (due, days) => {
      const today = addDays(due, days);
      expect(rentReminderKind({ dueDate: due, status: "due" }, today)).toBe("rent_d7");
      expect(
        rentReminderKind({ dueDate: due, status: "due" }, today, { earlyReminderSent: true }),
      ).toBeNull();
    }),
  );
});

test("TC-NOT-002.2 nothing for a paid or cancelled month, whatever the day", () => {
  fc.assert(
    fc.property(
      isoDate,
      offset,
      fc.constantFrom("paid", "cancelled") as fc.Arbitrary<"paid" | "cancelled">,
      (due, days, status) => {
        expect(rentReminderKind({ dueDate: due, status }, addDays(due, days))).toBeNull();
      },
    ),
  );
});

test("TC-NOT-002.3 BR-03 nothing once the tenancy has ended or the renter has moved out", () => {
  fc.assert(
    fc.property(isoDate, offset, fc.integer({ min: -30, max: 30 }), (due, days, stopShift) => {
      const today = addDays(due, days);
      const stopFrom = addDays(today, stopShift);
      const kind = rentReminderKind({ dueDate: due, status: "overdue" }, today, { stopFrom });
      if (today >= stopFrom) expect(kind).toBeNull();
    }),
    { numRuns: 2000 },
  );
  // Ends 14/01/2028: chased up to and including that day. A move-out on 10/01 stops it from 10/01.
  expect(remindersStopFrom({ endDate: "2028-01-14", moveOutDate: null })).toBe("2028-01-15");
  expect(remindersStopFrom({ endDate: "2028-01-14", moveOutDate: "2028-01-10" })).toBe("2028-01-10");
  expect(remindersStopFrom({ endDate: "2028-01-14", moveOutDate: "2028-03-01" })).toBe("2028-01-15");
});

test("TC-NOT-002.4 the lead time comes from settings", () => {
  expect(
    rentReminderKind({ dueDate: "2027-03-15", status: "upcoming" }, "2027-03-05", { leadDays: 10 }),
  ).toBe("rent_d7");
  expect(
    rentReminderKind({ dueDate: "2027-03-15", status: "upcoming" }, "2027-03-04", { leadDays: 10 }),
  ).toBeNull();
});
