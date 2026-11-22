import { expect, test } from "vitest";
import { AVAILABLE_STATUSES, manualStatusOptions } from "./unit-status.ts";

// use-cases.md §3.1: every manual arrow in the state diagram, and none that isn't there.

test("from Vacant: Reserved (booking made) or Unavailable (maintenance)", () => {
  expect(manualStatusOptions("vacant", "vacant")).toEqual(["reserved", "unavailable"]);
});

test("from Occupied: only Notice Given; Vacant comes from closing the tenancy", () => {
  expect(manualStatusOptions("occupied", "occupied")).toEqual(["notice_given"]);
});

test("Reserved, Unavailable and Notice Given return to what the tenancies imply", () => {
  expect(manualStatusOptions("reserved", "vacant")).toEqual(["vacant"]);
  expect(manualStatusOptions("unavailable", "vacant")).toEqual(["vacant"]);
  expect(manualStatusOptions("notice_given", "occupied")).toEqual(["occupied"]);
  // The renter's tenancy started while the unit was Reserved: it returns to Occupied, not Vacant.
  expect(manualStatusOptions("reserved", "occupied")).toEqual(["occupied"]);
});

test("no manual Occupied from Vacant, even when a tenancy has started (the nightly run does that)", () => {
  expect(manualStatusOptions("vacant", "occupied")).toEqual([]);
});

test("CR-006: Agents see Vacant and Notice Given units, nothing else", () => {
  expect(AVAILABLE_STATUSES).toEqual(["vacant", "notice_given"]);
});
