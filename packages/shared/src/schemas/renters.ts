import { z } from "zod";
import { optionalText } from "./properties.ts";

/** FR-RNT-001: a renter's ID, when recorded, is a Malaysian NRIC or a passport (optional since CR-007). */
export const ID_TYPES = ["nric", "passport"] as const;
export type IdType = (typeof ID_TYPES)[number];

/**
 * FR-RNT-002: the stored form of an ID number, or null if it isn't valid. NRIC: 12 digits, typed with or without
 * the dashes ("900101-14-5678"). Passport: 5–20 letters and digits, kept in capitals.
 */
export function normaliseIdNumber(type: IdType, typed: string): string | null {
  const compact = typed.replace(/[\s-]/g, "");
  if (type === "nric") return /^\d{12}$/.test(compact) ? compact : null;
  const upper = compact.toUpperCase();
  return /^[A-Z0-9]{5,20}$/.test(upper) ? upper : null;
}

/** FR-RNT-002: an NRIC as Malaysians write it, `YYMMDD-PB-###G`; a passport number as stored. */
export const formatIdNumber = (type: IdType, idNumber: string) =>
  type === "nric" ? `${idNumber.slice(0, 6)}-${idNumber.slice(6, 8)}-${idNumber.slice(8)}` : idNumber;

/** FR-RNT-004: everywhere but the Admin's "Show", only the last 4 characters: `******-**-1234` or `****1234`. */
export const maskIdNumber = (type: IdType, last4: string) =>
  type === "nric" ? `******-**-${last4}` : `****${last4}`;

/**
 * Phone numbers as digits for comparing (FR-RNT-003): "012-345 6789", "0123456789" and "+60 12-345 6789" are the
 * same number. The international prefix 60 becomes the local 0.
 */
export const phoneDigits = (phone: string) => phone.replace(/\D/g, "").replace(/^60(?=1)/, "0");

/** A phone number as typed: digits, spaces, dashes, an optional leading +; 9 to 15 digits in all. */
export const phoneNumber = z
  .string()
  .trim()
  .regex(/^\+?[\d\s-]+$/)
  .refine((v) => {
    const n = v.replace(/\D/g, "").length;
    return n >= 9 && n <= 15;
  });

/** The renter form's fields (FR-RNT-001). Only these exist (NFR-PRIV-002, data minimisation). */
const renterFields = {
  fullName: z.string().trim().min(1).max(120),
  idType: z.enum(ID_TYPES),
  phone: phoneNumber,
  email: z
    .union([z.literal(""), z.email().max(254)])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  nationality: optionalText(60),
  emergencyName: optionalText(120),
  emergencyPhone: z
    .union([z.literal(""), phoneNumber])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  employer: optionalText(120),
  notes: optionalText(2000),
  /** The "Save anyway" after the duplicate warning (FR-RNT-003). */
  allowDuplicate: z.boolean().optional(),
};

/**
 * Normalises a typed ID number for its type, or reports it at the idNumber field. No number (CR-007: the ID is
 * optional) means no ID at all: type and number are both null, so a type is never stored without its number.
 */
function withIdNumber<T extends { idType: IdType; idNumber?: string }>(
  input: T,
  ctx: z.RefinementCtx,
): Omit<T, "idType" | "idNumber"> & { idType: IdType | null; idNumber: string | null } {
  if (!input.idNumber) return { ...input, idType: null, idNumber: null };
  const idNumber = normaliseIdNumber(input.idType, input.idNumber);
  if (idNumber === null) {
    ctx.addIssue({ code: "custom", path: ["idNumber"], message: `invalid ${input.idType}` });
    return z.NEVER;
  }
  return { ...input, idNumber };
}

/**
 * FR-RNT-001/002: a new renter. The ID number may be left empty (CR-007); when typed it must be valid for its type.
 * Strict: unknown fields are refused.
 */
export const RenterInput = z
  .strictObject({ ...renterFields, idNumber: z.string().trim().max(30).optional() })
  .transform(withIdNumber);
export type RenterInput = z.input<typeof RenterInput>;
export type RenterData = z.output<typeof RenterInput>;

/**
 * Editing a renter. Nobody sees the full ID number while editing (it is only ever shown by "Show", which is
 * audited), so an empty ID number means "keep it" (or "still none"); type a new one to change or add it.
 */
export const RenterUpdate = z
  .strictObject({ ...renterFields, idNumber: z.string().trim().max(30).optional() })
  .transform((input, ctx) =>
    input.idNumber
      ? withIdNumber({ ...input, idNumber: input.idNumber }, ctx)
      : { ...input, idNumber: undefined },
  );
export type RenterUpdate = z.input<typeof RenterUpdate>;
export type RenterUpdateData = z.output<typeof RenterUpdate>;
