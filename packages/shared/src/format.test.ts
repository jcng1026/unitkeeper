import { expect, test } from "vitest";
import { formatDate, formatDateTime, formatRM, parseRM } from "./format.ts";

test("formatRM formats integer sen as ringgit", () => {
  expect(formatRM(180_000)).toBe("RM 1,800.00");
  expect(formatRM(1)).toBe("RM 0.01");
  expect(formatRM(1_875_000)).toBe("RM 18,750.00");
  expect(formatRM(-4_250)).toBe("-RM 42.50");
});

test("formatRM refuses fractional sen", () => {
  expect(() => formatRM(0.1 + 0.2)).toThrow(RangeError);
});

test("formatDate uses DD/MM/YYYY", () => {
  expect(formatDate("2027-03-15")).toBe("15/03/2027");
});

test("formatDateTime shows Malaysia time (UTC+8), 24-hour, and crosses midnight correctly", () => {
  expect(formatDateTime("2027-03-16T00:58:00Z")).toBe("16/03/2027 08:58");
  // 17:30 UTC is already the next day in Kuala Lumpur.
  expect(formatDateTime(new Date("2027-12-31T17:30:00Z"))).toBe("01/01/2028 01:30");
});

test("parseRM turns typed amounts into sen and refuses anything ambiguous", () => {
  expect(parseRM("1,800")).toBe(180000);
  expect(parseRM("RM 1,800.50")).toBe(180050);
  expect(parseRM("1800.5")).toBe(180050);
  expect(parseRM(" 0 ")).toBe(0);
  // Round-trips with formatRM.
  expect(formatRM(parseRM("12,345.67") ?? -1)).toBe("RM 12,345.67");
  for (const bad of ["", "abc", "-10", "1.234", "1,80a", "RM"]) expect(parseRM(bad)).toBeNull();
});
