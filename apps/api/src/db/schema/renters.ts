import { sql } from "drizzle-orm";
import { check, index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { citext } from "./users.ts";

// Mirrors docs/03-design/schema.sql (renters). Archive and purge (FR-RET-*) arrive in Sprint 6; their columns are
// here already so the purge check constraint is right from the start.

const tsz = (name: string) => timestamp(name, { withTimezone: true });

export const idType = pgEnum("id_type", ["nric", "passport"]);

/**
 * FR-RNT-001/002: a person who rents (or rented) a unit. Renters don't log in. Only the fields FR-RNT-001 lists
 * exist (NFR-PRIV-002). The full ID number is returned only by the Admin's "Show" (FR-RNT-004, FR-ACL-006); lists
 * use `id_last4`.
 */
export const renters = pgTable(
  "renters",
  {
    id: uuid("id").primaryKey(),
    fullName: text("full_name"),
    idType: idType("id_type"),
    idNumber: text("id_number"),
    idLast4: text("id_last4"),
    phone: text("phone"),
    email: citext("email"),
    nationality: text("nationality"),
    emergencyName: text("emergency_name"),
    emergencyPhone: text("emergency_phone"),
    employer: text("employer"),
    notes: text("notes"),
    anonCode: text("anon_code").unique(),
    archivedAt: tsz("archived_at"),
    purgedAt: tsz("purged_at"),
    createdAt: tsz("created_at").notNull().defaultNow(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
    deletedAt: tsz("deleted_at"),
  },
  (t) => [
    // Until a purge (Sprint 6) blanks them, name and phone are required. The ID is optional (CR-007).
    check(
      "renters_required_until_purged",
      sql`${t.purgedAt} IS NOT NULL OR (${t.fullName} IS NOT NULL AND ${t.phone} IS NOT NULL)`,
    ),
    // An ID number always says what kind it is (the format checks below depend on it).
    check("renters_id_has_type", sql`${t.idNumber} IS NULL OR ${t.idType} IS NOT NULL`),
    check("renters_nric_12_digits", sql`${t.idType} <> 'nric' OR ${t.idNumber} ~ '^[0-9]{12}$'`),
    check("renters_passport_format", sql`${t.idType} <> 'passport' OR ${t.idNumber} ~ '^[A-Za-z0-9]{5,20}$'`),
    // FR-SRCH-002: "contains" search on names, Chinese included.
    index("renters_name_trgm").using("gin", sql`${t.fullName} gin_trgm_ops`),
    index("renters_phone").on(t.phone),
    index("renters_last4").on(t.idLast4),
  ],
);
