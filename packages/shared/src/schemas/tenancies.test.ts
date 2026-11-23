import { expect, test } from "vitest";
import { TenancyInput, tenancyStatus } from "./tenancies.ts";

test("TC-TEN-004 status is derived from the dates and the move-out (Malaysia's today)", () => {
  const t = { startDate: "2027-01-15", endDate: "2028-01-14", moveOutDate: null };
  expect(tenancyStatus(t, "2027-01-14")).toBe("upcoming");
  expect(tenancyStatus(t, "2027-01-15")).toBe("active");
  expect(tenancyStatus(t, "2028-01-14")).toBe("active");
  expect(tenancyStatus(t, "2028-01-15")).toBe("expired");
  expect(tenancyStatus({ ...t, moveOutDate: "2027-09-30" }, "2027-06-01")).toBe("closed");
});

test("the tenancy form: whole months 1–120, rent above zero, a real calendar date", () => {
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
