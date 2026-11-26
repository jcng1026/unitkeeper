import { z } from "zod";

/** FR-PROP-001: the 13 states and 3 federal territories, as Malaysians write them on addresses. */
export const MY_STATES = [
  "Johor",
  "Kedah",
  "Kelantan",
  "Melaka",
  "Negeri Sembilan",
  "Pahang",
  "Perak",
  "Perlis",
  "Pulau Pinang",
  "Sabah",
  "Sarawak",
  "Selangor",
  "Terengganu",
  "W.P. Kuala Lumpur",
  "W.P. Labuan",
  "W.P. Putrajaya",
] as const;

export const UNIT_TYPES = ["condo", "apartment", "landed", "shop", "other"] as const;
export const FURNISHINGS = ["unfurnished", "partly", "fully"] as const;
export const UNIT_STATUSES = ["vacant", "reserved", "occupied", "notice_given", "unavailable"] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

/** Optional text: "" from an empty form field means "not filled in", stored as null. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

/** FR-PROP-001. Strict: unknown fields are refused, not ignored. Used for create and edit alike. */
export const PropertyInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  address: z.string().trim().min(1).max(300),
  postcode: z
    .string()
    .trim()
    .regex(/^(\d{5})?$/)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  city: optionalText(80),
  state: z.enum(MY_STATES).nullable().optional(),
});
export type PropertyInput = z.infer<typeof PropertyInput>;

const count = z.number().int().min(0).max(50).nullable().optional();

/** FR-PROP-002: everything but the unit number is optional. Money is in sen (RM 1,800.00 = 180000). */
const unitFields = {
  unitNumber: z.string().trim().min(1).max(30),
  floor: optionalText(10),
  type: z.enum(UNIT_TYPES).nullable().optional(),
  bedrooms: count,
  bathrooms: count,
  builtUpSqft: z.number().int().min(1).max(1_000_000).nullable().optional(),
  furnishing: z.enum(FURNISHINGS).nullable().optional(),
  askingRentSen: z.number().int().min(0).max(100_000_000).nullable().optional(),
  notes: optionalText(2000),
};

export const UnitCreate = z.strictObject({ propertyId: z.uuid(), ...unitFields });
export type UnitCreate = z.infer<typeof UnitCreate>;

/** Editing a unit never moves it to another property: create it again there instead. */
export const UnitUpdate = z.strictObject(unitFields);
export type UnitUpdate = z.infer<typeof UnitUpdate>;

/** FR-PROP-005: a manual status change. The reason is optional but recorded with who and when. */
export const UnitStatusChange = z.strictObject({
  status: z.enum(UNIT_STATUSES),
  reason: optionalText(200),
  /** FR-VIEW-017: the Admin saw the unit's viewings to come and still makes it unavailable. */
  confirmViewings: z.boolean().optional(),
});
export type UnitStatusChange = z.infer<typeof UnitStatusChange>;
