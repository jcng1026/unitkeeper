import { expect, test } from "vitest";
import { rentPeriods } from "../rules/dates.ts";
import { TenancyInput, isMigrated, paidUpToProblem, rentForPeriod, tenancyStatus } from "./tenancies.ts";

test("TC-TEN-004 status is derived from the dates and the move-out (Malaysia's today)", () => {
  const t = { startDate: "2027-01-15", endDate: "2028-01-14", moveOutDate: null };
  expect(tenancyStatus(t, "2027-01-14")).toBe("upcoming");
  expect(tenancyStatus(t, "2027-01-15")).toBe("active");
  expect(tenancyStatus(t, "2028-01-14")).toBe("active");
  expect(tenancyStatus(t, "2028-01-15")).toBe("expired");
  expect(tenancyStatus({ ...t, moveOutDate: "2027-09-30" }, "2027-06-01")).toBe("closed");
});

test("TC-TEN-001.9 the tenancy form: whole months 1–120, rent above zero, a real calendar date", () => {
  const ok = {
    unitId: "01a00000-0000-7000-8000-000000000001",
    renterId: "01a00000-0000-7000-8000-000000000002",
    startDate: "2027-01-15",
    durationMonths: 12,
    monthlyRentSen: 180000,
  };
  expect(TenancyInput.parse({ ...ok, notes: "" })).toEqual({ ...ok, notes: null });
  for (const bad of [
    { ...ok, durationMonths: 0 },
    { ...ok, durationMonths: 121 },
    { ...ok, durationMonths: 1.5 },
    { ...ok, monthlyRentSen: 0 },
    { ...ok, startDate: "2027-02-30" },
    { ...ok, startDate: "15/01/2027" },
    { ...ok, endDate: "2028-01-14" }, // generated, never sent
  ]) {
    expect(TenancyInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  }
});

test("TC-TEN-005.1 'rent paid up to': required for a past start, refused for a future one, within the tenancy", () => {
  const today = "2026-11-20";
  const june = { startDate: "2026-06-10", durationMonths: 12 };
  expect(paidUpToProblem({ ...june, paidUpTo: undefined }, today)).toBe("required");
  expect(paidUpToProblem({ ...june, paidUpTo: "2026-11" }, today)).toBeNull();
  expect(paidUpToProblem({ ...june, paidUpTo: null }, today)).toBeNull(); // nothing paid yet
  expect(paidUpToProblem({ ...june, paidUpTo: "2027-02" }, today)).toBeNull(); // paid in advance
  expect(paidUpToProblem({ ...june, paidUpTo: "2026-05" }, today)).toBe("outside"); // before the start
  expect(paidUpToProblem({ ...june, paidUpTo: "2027-05" }, today)).toBeNull(); // the last rent due
  expect(paidUpToProblem({ ...june, paidUpTo: "2027-06" }, today)).toBe("outside"); // no rent due in June 2027
  expect(
    paidUpToProblem({ startDate: "2026-11-20", durationMonths: 12, paidUpTo: undefined }, today),
  ).toBeNull();
  expect(paidUpToProblem({ startDate: "2026-12-01", durationMonths: 12, paidUpTo: "2026-12" }, today)).toBe(
    "not_allowed",
  );
  expect(TenancyInput.safeParse({ ...june, paidUpTo: "2026-13" }).success).toBe(false);
});

test("TC-TEN-005.9 US-13 story: paid up to November 2026 marks June–November as migrated, December onwards open", () => {
  const dues = rentPeriods("2026-06-10", 12).map((p) => p.dueDate);
  expect(dues.filter((d) => isMigrated(d, "2026-11"))).toEqual([
    "2026-06-10",
    "2026-07-10",
    "2026-08-10",
    "2026-09-10",
    "2026-10-10",
    "2026-11-10",
  ]);
  expect(isMigrated("2026-12-10", "2026-11")).toBe(false);
  expect(isMigrated("2026-06-10", null)).toBe(false);
});

test("TC-TEN-009 rent per month with amendments: the latest that applies wins, in any order of entry", () => {
  const amendments = [
    { effectivePeriodNo: 7, monthlyRentSen: 190000 },
    { effectivePeriodNo: 3, monthlyRentSen: 185000 }, // entered later, for an earlier month
  ];
  const rents = Array.from({ length: 12 }, (_, i) => rentForPeriod(i + 1, 180000, amendments));
  expect(rents).toEqual([
    180000, 180000, 185000, 185000, 185000, 185000, 190000, 190000, 190000, 190000, 190000, 190000,
  ]);
  expect(rentForPeriod(5, 180000, [])).toBe(180000);
});
