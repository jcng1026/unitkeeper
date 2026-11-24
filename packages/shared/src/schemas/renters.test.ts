import { expect, test } from "vitest";
import {
  RenterInput,
  RenterUpdate,
  formatIdNumber,
  maskIdNumber,
  normaliseIdNumber,
  phoneDigits,
} from "./renters.ts";

const ali = { fullName: "Ali bin Abu", idType: "nric", idNumber: "900101-14-5678", phone: "012-3456789" };

test("TC-RNT-002.1 NRIC: 12 digits, with or without dashes; 11 digits or letters are refused", () => {
  expect(normaliseIdNumber("nric", "900101-14-5678")).toBe("900101145678");
  expect(normaliseIdNumber("nric", " 900101 14 5678 ")).toBe("900101145678");
  expect(normaliseIdNumber("nric", "90010114567")).toBeNull(); // US-11: 11 digits
  expect(normaliseIdNumber("nric", "90010114567X")).toBeNull();
});

test("TC-RNT-002.2 passport: 5–20 letters and digits, kept in capitals", () => {
  expect(normaliseIdNumber("passport", "a1234567")).toBe("A1234567");
  expect(normaliseIdNumber("passport", "A12")).toBeNull();
  expect(normaliseIdNumber("passport", "A".repeat(21))).toBeNull();
  expect(normaliseIdNumber("passport", "A1234/567")).toBeNull();
});

test("NRIC shown as YYMMDD-PB-###G; masked to the last 4 everywhere else (FR-RNT-004)", () => {
  expect(formatIdNumber("nric", "900101145678")).toBe("900101-14-5678");
  expect(formatIdNumber("passport", "A1234567")).toBe("A1234567");
  expect(maskIdNumber("nric", "5678")).toBe("******-**-5678");
  expect(maskIdNumber("passport", "4567")).toBe("****4567");
});

test("phones compare as digits, +60 counting as 0 (FR-RNT-003)", () => {
  expect(phoneDigits("012-3456789")).toBe("0123456789");
  expect(phoneDigits("+60 12-345 6789")).toBe("0123456789");
  expect(phoneDigits("60123456789")).toBe("0123456789");
  // A Singapore number keeps its 65.
  expect(phoneDigits("+65 9123 4567")).toBe("6591234567");
});

test("the renter form: required fields, the ID normalised, empty optional fields become null", () => {
  expect(RenterInput.parse({ ...ali, email: "", emergencyPhone: "", notes: " " })).toEqual({
    ...ali,
    idNumber: "900101145678",
    email: null,
    emergencyPhone: null,
    notes: null,
  });
  const bad = RenterInput.safeParse({ ...ali, idNumber: "90010114567" });
  expect(bad.success).toBe(false);
  expect(bad.error?.issues.map((i) => i.path.join("."))).toEqual(["idNumber"]);

  for (const wrong of [
    { ...ali, fullName: "" },
    { ...ali, phone: "12345" },
    { ...ali, phone: "call me" },
    { ...ali, email: "not-an-email" },
    { ...ali, idType: "driving_licence" },
    { ...ali, race: "x" }, // not a field we collect (NFR-PRIV-002)
  ]) {
    expect(RenterInput.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
  }
});

test("editing: an empty ID number keeps the current one; a typed one is checked like a new one", () => {
  const rest = { fullName: ali.fullName, idType: ali.idType, phone: ali.phone };
  expect(RenterUpdate.parse({ ...rest, idNumber: "" }).idNumber).toBeUndefined();
  expect(RenterUpdate.parse(rest).idNumber).toBeUndefined();
  expect(RenterUpdate.parse({ ...rest, idNumber: "900101-14-5678" }).idNumber).toBe("900101145678");
  expect(RenterUpdate.safeParse({ ...rest, idNumber: "123" }).success).toBe(false);
});

test("TC-RNT-001.4 CR-007 the ID is optional: no number means no ID at all; a typed one is still checked", () => {
  for (const blank of [undefined, "", "   "]) {
    const parsed = RenterInput.parse({ ...ali, idNumber: blank });
    // No type without a number: nothing about an ID is stored.
    expect([parsed.idType, parsed.idNumber], JSON.stringify(blank)).toEqual([null, null]);
  }
  expect(RenterInput.parse({ ...ali, idType: "passport", idNumber: "a1234567" }).idNumber).toBe("A1234567");
  expect(RenterInput.safeParse({ ...ali, idNumber: "123" }).success).toBe(false);
});
