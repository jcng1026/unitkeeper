import { expect, test } from "vitest";
import { can } from "./permissions.ts";

// The SRS §3.2 permission matrix, row by row for what exists so far.
test.each([
  ["users:manage", true, false],
  ["property:manage", true, false],
  ["unit:create", true, false],
  ["unit:view", true, true],
  ["unit:edit", true, false],
  ["unit:status", true, false],
  ["renter:manage", true, false],
  ["tenancy:manage", true, false],
  ["payment:manage", true, false],
  ["record:delete", true, false],
  ["search", true, true],
  ["viewing:book", true, true],
  ["viewing:decide", true, false],
] as const)("%s: Admin %s, Agent %s", (action, admin, agent) => {
  expect(can("admin", action)).toBe(admin);
  expect(can("agent", action)).toBe(agent);
});
