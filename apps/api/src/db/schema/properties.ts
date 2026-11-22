import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (properties, units). The unit cover photo (cover_file_id) arrives with file
// storage in Sprint 3.

const tsz = (name: string) => timestamp(name, { withTimezone: true });

export const unitType = pgEnum("unit_type", ["condo", "apartment", "landed", "shop", "other"]);
export const furnishing = pgEnum("furnishing", ["unfurnished", "partly", "fully"]);
export const unitStatus = pgEnum("unit_status", [
  "vacant",
  "reserved",
  "occupied",
  "notice_given",
  "unavailable",
]);

/** FR-PROP-001: a building or estate. */
export const properties = pgTable(
  "properties",
  {
    id: uuid("id").primaryKey(),
    name: text("name").notNull(),
    address: text("address").notNull(),
    postcode: text("postcode"),
    city: text("city"),
    state: text("state"),
    createdAt: tsz("created_at").notNull().defaultNow(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
    deletedAt: tsz("deleted_at"),
  },
  (t) => [
    check("properties_postcode_5_digits", sql`${t.postcode} ~ '^[0-9]{5}$'`),
    // Two properties with the same name would be impossible to tell apart in lists and search.
    uniqueIndex("properties_name_unique")
      .on(sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

/** FR-PROP-002/003: one rentable unit. Money in sen (ADR-007). */
export const units = pgTable(
  "units",
  {
    id: uuid("id").primaryKey(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id),
    unitNumber: text("unit_number").notNull(),
    floor: text("floor"),
    type: unitType("type"),
    bedrooms: smallint("bedrooms"),
    bathrooms: smallint("bathrooms"),
    builtUpSqft: integer("built_up_sqft"),
    furnishing: furnishing("furnishing"),
    askingRentSen: integer("asking_rent_sen"),
    notes: text("notes"),
    status: unitStatus("status").notNull().default("vacant"),
    statusChangedAt: tsz("status_changed_at").notNull().defaultNow(),
    createdAt: tsz("created_at").notNull().defaultNow(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
    deletedAt: tsz("deleted_at"),
  },
  (t) => [
    check("units_bedrooms_non_negative", sql`${t.bedrooms} >= 0`),
    check("units_bathrooms_non_negative", sql`${t.bathrooms} >= 0`),
    check("units_built_up_positive", sql`${t.builtUpSqft} > 0`),
    check("units_asking_rent_non_negative", sql`${t.askingRentSen} >= 0`),
    // FR-PROP-002: unit number unique within its property, ignoring case ("b-12-3" = "B-12-3").
    uniqueIndex("units_number_per_property")
      .on(t.propertyId, sql`lower(${t.unitNumber})`)
      .where(sql`${t.deletedAt} IS NULL`),
    index("units_property_idx").on(t.propertyId),
  ],
);

/**
 * FR-PROP-006: which Agents look after which units. Several Agents per unit are allowed (decision A8). This table
 * is what limits an Agent to their own units (FR-ACL-002, US-08).
 */
export const unitAssignments = pgTable(
  "unit_assignments",
  {
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    assignedBy: uuid("assigned_by")
      .notNull()
      .references(() => users.id),
    assignedAt: tsz("assigned_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.unitId, t.userId] }), index("unit_assignments_user").on(t.userId)],
);

/**
 * FR-PROP-005: every status change, manual or automatic, with who, when and why. `changed_by` is null when the
 * system changed it (a tenancy starting or closing, FR-PROP-004).
 */
export const unitStatusHistory = pgTable(
  "unit_status_history",
  {
    id: uuid("id").primaryKey(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    fromStatus: unitStatus("from_status"),
    toStatus: unitStatus("to_status").notNull(),
    changedBy: uuid("changed_by").references(() => users.id),
    reason: text("reason"),
    changedAt: tsz("changed_at").notNull().defaultNow(),
  },
  (t) => [index("unit_status_history_unit").on(t.unitId, t.changedAt)],
);
