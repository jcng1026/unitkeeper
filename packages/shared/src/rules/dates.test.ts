import { describe, expect, test } from "vitest";
import { addMonths, businessDate, daysBetween, endDate, rentPeriods, rentStatus } from "./dates.ts";

const dues = (start: string, months: number) => rentPeriods(start, months).map((p) => p.dueDate);

describe("TC-RENT-002 / TC-TEN-002 due dates and end date", () => {
  test("TC-RENT-002.1 start 15/01/2027, 12 months: due on the 15th, ends 14/01/2028", () => {
    expect(endDate("2027-01-15", 12)).toBe("2028-01-14");
    expect(dues("2027-01-15", 12)).toEqual([
      "2027-01-15", "2027-02-15", "2027-03-15", "2027-04-15", "2027-05-15", "2027-06-15",
      "2027-07-15", "2027-08-15", "2027-09-15", "2027-10-15", "2027-11-15", "2027-12-15",
    ]); // prettier-ignore
  });

  test("TC-RENT-002.2 anchor day 31 clamps to month end and never drifts", () => {
    expect(dues("2027-01-31", 4)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(endDate("2027-01-31", 4)).toBe("2027-05-30");
  });

  test("TC-RENT-002.3 February in a leap year is the 29th", () => {
    expect(dues("2028-01-31", 2)).toEqual(["2028-01-31", "2028-02-29"]);
  });

  test("TC-RENT-002.4 start 30/11/2027, 3 months", () => {
    expect(dues("2027-11-30", 3)).toEqual(["2027-11-30", "2027-12-30", "2028-01-30"]);
    expect(endDate("2027-11-30", 3)).toBe("2028-02-28");
  });

  test("TC-RENT-002.5 start on 29 February: anniversary clamps to 28 February", () => {
    const d = dues("2028-02-29", 12);
    expect(d[0]).toBe("2028-02-29");
    expect(d[11]).toBe("2029-01-29");
    expect(endDate("2028-02-29", 12)).toBe("2029-02-27");
  });

  test("addMonths crosses year boundaries both ways", () => {
    expect(addMonths("2027-12-31", 2)).toBe("2028-02-29");
    expect(addMonths("2027-03-31", -1)).toBe("2027-02-28");
  });

  test("property: every due date is in its own month and never later than the anchor day", () => {
    for (let i = 0; i < 2000; i++) {
      const y = 2025 + (i % 6);
      const m = 1 + ((i * 7) % 12);
      const day = 1 + ((i * 13) % 31);
      const start = `${y}-${String(m).padStart(2, "0")}-${String(Math.min(day, 28)).padStart(2, "0")}`;
      const months = 1 + (i % 24);
      rentPeriods(start, months).forEach((p, k) => {
        const expectedMonth = ((m - 1 + k) % 12) + 1;
        expect(Number(p.dueDate.slice(5, 7))).toBe(expectedMonth);
        expect(Number(p.dueDate.slice(8, 10))).toBeLessThanOrEqual(Number(start.slice(8, 10)));
      });
    }
  });
});

describe("TC-RENT-005 rent status", () => {
  const base = { dueDate: "2027-03-15", amountSen: 180_000, paidSen: 0 };

  test("TC-RENT-002.6 upcoming → due (7 days before) → overdue", () => {
    expect(rentStatus({ ...base, today: "2027-03-07" })).toBe("upcoming");
    expect(rentStatus({ ...base, today: "2027-03-08" })).toBe("due");
    expect(rentStatus({ ...base, today: "2027-03-15" })).toBe("due");
    expect(rentStatus({ ...base, today: "2027-03-16" })).toBe("overdue");
    expect(daysBetween("2027-03-15", "2027-03-16")).toBe(1);
  });

  test("TC-RENT-002.7 part payment is partial before the due date and overdue after it", () => {
    expect(rentStatus({ ...base, paidSen: 100_000, today: "2027-03-12" })).toBe("partial");
    expect(rentStatus({ ...base, paidSen: 100_000, today: "2027-03-16" })).toBe("overdue");
  });

  test("paid in full, migrated and cancelled periods", () => {
    expect(rentStatus({ ...base, paidSen: 180_000, today: "2027-04-01" })).toBe("paid");
    expect(rentStatus({ ...base, migrated: true, today: "2027-04-01" })).toBe("paid");
    expect(rentStatus({ ...base, cancelled: true, today: "2027-04-01" })).toBe("cancelled");
  });

  test("lead time comes from settings", () => {
    expect(rentStatus({ ...base, today: "2027-03-05", leadDays: 10 })).toBe("due");
  });
});

test("TC-RENT-002.8 the business date is Malaysia's: 23:30 UTC is already tomorrow in Kuala Lumpur", () => {
  expect(businessDate(new Date("2027-02-28T15:59:59Z"))).toBe("2027-02-28"); // 23:59:59 MYT
  expect(businessDate(new Date("2027-02-28T16:00:00Z"))).toBe("2027-03-01"); // 00:00 MYT
});
