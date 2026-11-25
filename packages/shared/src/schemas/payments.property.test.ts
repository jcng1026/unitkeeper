import fc from "fast-check";
import { expect, test } from "vitest";
import { addDays, daysBetween, daysInMonth } from "../rules/dates.ts";
import { PaymentInput, rentMonthState } from "./payments.ts";

// FR-RENT-005/007 (TC-RENT-005): a rent month's state, checked over thousands of months, payments and days.

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = fc
  .record({
    y: fc.integer({ min: 2024, max: 2032 }),
    m: fc.integer({ min: 1, max: 12 }),
    d: fc.integer({ min: 1, max: 31 }),
  })
  .map(({ y, m, d }) => `${y}-${pad(m)}-${pad(Math.min(d, daysInMonth(y, m)))}`);
const sen = fc.oneof(fc.integer({ min: 1, max: 500_000 }), fc.constantFrom(1, 99, 100, 180_000));
// How far today is from the due date: weighted to the edges (−8, −7, 0, +1) where the status changes.
const offset = fc.oneof(fc.integer({ min: -60, max: 60 }), fc.constantFrom(-8, -7, -1, 0, 1));
const month = fc
  .record({
    dueDate: isoDate,
    amountSen: sen,
    paidShare: fc.oneof(fc.double({ min: 0, max: 1.5, noNaN: true }), fc.constantFrom(0, 0.5, 1, 1.2)),
    offset,
  })
  .map(({ dueDate, amountSen, paidShare, offset }) => ({
    dueDate,
    amountSen,
    paidSen: Math.round(amountSen * paidShare),
    today: addDays(dueDate, offset),
  }));

test("TC-RENT-005.1 paid in full is Paid, whatever the date; nothing is owed and nothing overdue", () => {
  fc.assert(
    fc.property(month, (m) => {
      const s = rentMonthState(m, m.today);
      if (m.paidSen >= m.amountSen) {
        expect(s).toMatchObject({ status: "paid", remainingSen: 0, daysOverdue: 0 });
      } else {
        expect(s.status).not.toBe("paid");
        expect(s.remainingSen).toBe(m.amountSen - m.paidSen);
      }
    }),
    { numRuns: 3000 },
  );
});

test("TC-RENT-005.2 unpaid after the due date is Overdue by exactly the days since it; before it, never", () => {
  fc.assert(
    fc.property(month, (m) => {
      const s = rentMonthState(m, m.today);
      const late = m.today > m.dueDate && m.paidSen < m.amountSen;
      expect(s.status === "overdue").toBe(late);
      expect(s.daysOverdue).toBe(late ? daysBetween(m.dueDate, m.today) : 0);
      if (late) expect(s.daysOverdue).toBeGreaterThanOrEqual(1);
    }),
    { numRuns: 3000 },
  );
});

test("TC-RENT-005.3 before the due date: Partial once anything is paid, else Due within 7 days, else Upcoming", () => {
  fc.assert(
    fc.property(month, (m) => {
      if (m.today > m.dueDate || m.paidSen >= m.amountSen) return;
      const s = rentMonthState(m, m.today);
      const expected = m.paidSen > 0 ? "partial" : m.today >= addDays(m.dueDate, -7) ? "due" : "upcoming";
      expect(s.status).toBe(expected);
    }),
    { numRuns: 3000 },
  );
});

test("TC-RENT-005.4 cancelled and paid-before-UnitKeeper months owe nothing", () => {
  fc.assert(
    fc.property(month, fc.boolean(), (m, cancelled) => {
      const s = rentMonthState({ ...m, cancelled, migrated: !cancelled }, m.today);
      expect(s.status).toBe(cancelled ? "cancelled" : "paid");
      expect([s.remainingSen, s.daysOverdue]).toEqual([0, 0]);
    }),
  );
});

test("TC-RENT-003.1 a payment: whole sen above zero; 'Other' needs a note; unknown fields refused", () => {
  const ok = { amountSen: 180000, paidOn: "2027-03-16", method: "duitnow_qr" };
  expect(PaymentInput.safeParse(ok).success).toBe(true);
  for (const amountSen of [0, -1, 1.5])
    expect(PaymentInput.safeParse({ ...ok, amountSen }).success).toBe(false);
  expect(PaymentInput.safeParse({ ...ok, method: "other" }).success).toBe(false);
  expect(PaymentInput.safeParse({ ...ok, method: "other", methodNote: "  " }).success).toBe(false);
  expect(PaymentInput.safeParse({ ...ok, method: "other", methodNote: "Paid to the agent" }).success).toBe(
    true,
  );
  expect(PaymentInput.safeParse({ ...ok, paidOn: "2027-02-30" }).success).toBe(false);
  expect(PaymentInput.safeParse({ ...ok, extra: 1 }).success).toBe(false);
});
