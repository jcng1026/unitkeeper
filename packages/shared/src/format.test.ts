import { expect, test } from "vitest";
import { formatDate, formatRM } from "./format.ts";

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
