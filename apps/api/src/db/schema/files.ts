import { sql } from "drizzle-orm";
import {
  check,
  customType,
  index,
  integer,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { units } from "./properties.ts";
import { tenancies } from "./tenancies.ts";
import { users } from "./users.ts";

// Mirrors docs/03-design/schema.sql (files, agreement_versions, photo_sets, photos). Unit photos join with US-19.

const tsz = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const fileKind = pgEnum("file_kind", ["agreement", "condition_photo", "unit_photo", "receipt"]);
export const agreementSource = pgEnum("agreement_source", ["upload", "scan"]);
export const photoSetKind = pgEnum("photo_set_kind", ["move_in", "move_out"]);

/**
 * FR-DOC-001 to -003: a stored file's facts. The bytes live on disk under FILES_DIR, outside any web-served
 * folder, at a random path; they are only ever served by the API after a permission check (no public URLs).
 */
export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey(),
    kind: fileKind("kind").notNull(),
    // yyyy/mm/<uuid>.pdf|jpg, relative to FILES_DIR.
    storagePath: text("storage_path").notNull().unique(),
    thumbPath: text("thumb_path"),
    mime: text("mime").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: bytea("sha256").notNull(),
    width: integer("width"),
    height: integer("height"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: tsz("created_at").notNull().defaultNow(),
    // Bytes deleted from disk by a purge (FR-RET-003); the row stays for the audit trail.
    purgedAt: tsz("purged_at"),
  },
  (t) => [
    check("files_mime", sql`${t.mime} IN ('application/pdf', 'image/jpeg')`),
    check("files_size", sql`${t.sizeBytes} > 0 AND ${t.sizeBytes} <= 20 * 1024 * 1024`),
  ],
);

/** FR-DOC-001: a tenancy's agreement, version by version; earlier versions stay downloadable. */
export const agreementVersions = pgTable(
  "agreement_versions",
  {
    id: uuid("id").primaryKey(),
    tenancyId: uuid("tenancy_id")
      .notNull()
      .references(() => tenancies.id),
    version: smallint("version").notNull(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id),
    source: agreementSource("source").notNull(),
    pageCount: smallint("page_count"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: tsz("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("agreement_versions_version_positive", sql`${t.version} >= 1`),
    unique("agreement_versions_tenancy_version").on(t.tenancyId, t.version),
    index("agreement_versions_file").on(t.fileId),
  ],
);

/** FR-DOC-011: a tenancy's optional move-in or move-out photo set (BR-10), one of each at most. */
export const photoSets = pgTable(
  "photo_sets",
  {
    id: uuid("id").primaryKey(),
    tenancyId: uuid("tenancy_id")
      .notNull()
      .references(() => tenancies.id),
    kind: photoSetKind("kind").notNull(),
    createdAt: tsz("created_at").notNull().defaultNow(),
  },
  (t) => [unique("photo_sets_tenancy_kind").on(t.tenancyId, t.kind)],
);

/**
 * FR-DOC-011/013: one photo, in a tenancy's photo set or (US-19) among a unit's photos, never both. The 60-photo
 * limits are checked by the API inside the insert transaction, with the set locked.
 */
export const photos = pgTable(
  "photos",
  {
    id: uuid("id").primaryKey(),
    photoSetId: uuid("photo_set_id").references(() => photoSets.id),
    unitId: uuid("unit_id").references(() => units.id),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id),
    caption: text("caption"),
    sortOrder: smallint("sort_order").notNull().default(0),
    createdAt: tsz("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("photos_one_owner", sql`(${t.photoSetId} IS NULL) <> (${t.unitId} IS NULL)`),
    check("photos_caption_length", sql`char_length(${t.caption}) <= 100`),
    index("photos_set").on(t.photoSetId, t.sortOrder),
    index("photos_unit").on(t.unitId, t.sortOrder),
    index("photos_file").on(t.fileId),
  ],
);
