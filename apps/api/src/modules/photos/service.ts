import type { FastifyRequest } from "fastify";
import { type SQL, and, asc, count, eq, isNull, max } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { files, photoSets, photos, properties, tenancies, units } from "../../db/schema/index.ts";
import { looksLikeImage, normalisePhoto } from "../../files/images.ts";
import type { FileStore } from "../../files/store.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";
import { type Viewer, unitScopeWithViewings } from "../properties/service.ts";

// Photos: US-18 condition photos of a tenancy (FR-DOC-011/012, NFR-PRIV-003, NFR-CMP-002; Admin only, CR-004)
// and US-19 unit photos (FR-DOC-013; Agents see those of available units, FR-ACL-002). The routes check the
// permission matrix and which unit a viewer may see before anything here runs.

export interface PhotoDeps {
  db: Db;
  clock: Clock;
  files: FileStore;
}

export type PhotoSetKind = "move_in" | "move_out";

/** FR-DOC-011/013: at most 60 photos in each set, and 60 photos of a unit. */
export const MAX_PHOTOS_PER_SET = 60;
/** FR-DOC-012: each photo as sent is at most 20 MB. */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

const notImage = () =>
  new AppError(400, "FILE_NOT_IMAGE", "errors.files.notImage", {
    fields: [{ path: "file", code: "not_image" }],
  });
const limitReached = () => new AppError(409, "PHOTO_LIMIT", "errors.files.photoLimit");

const photoColumns = {
  id: photos.id,
  fileId: photos.fileId,
  caption: photos.caption,
  width: files.width,
  height: files.height,
  createdAt: photos.createdAt,
};

type Writer = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A live tenancy, or 404 (deleted ones are gone for good, CR-008). */
async function liveTenancy(db: Pick<Db, "select">, id: string, lock = false) {
  const query = db
    .select({ id: tenancies.id })
    .from(tenancies)
    .where(and(eq(tenancies.id, id), isNull(tenancies.deletedAt)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw notFound();
  return row;
}

/** A live unit of a live property, or 404. Locked for adding: the limit is counted one upload at a time. */
async function liveUnit(db: Pick<Db, "select">, id: string, lock = false) {
  const query = db
    .select({ id: units.id })
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(eq(units.id, id), isNull(units.deletedAt), isNull(properties.deletedAt)));
  const [row] = lock ? await query.for("update", { of: units }) : await query;
  if (!row) throw notFound();
  return row;
}

const countWhere = async (db: Pick<Db, "select">, where: SQL | undefined) =>
  (
    await db
      .select({ n: count(), last: max(photos.sortOrder) })
      .from(photos)
      .leftJoin(photoSets, eq(photoSets.id, photos.photoSetId))
      .where(where)
  )[0] ?? { n: 0, last: null };

const inSet = (tenancyId: string, kind: PhotoSetKind) =>
  and(eq(photoSets.tenancyId, tenancyId), eq(photoSets.kind, kind));
const ofUnit = (unitId: string) => eq(photos.unitId, unitId);

/**
 * FR-DOC-012: a photo checked by its content and re-encoded (upright, ≤ 2048 px, JPEG, no EXIF/GPS) with its
 * thumbnail, written to disk. `discard` removes both again if the rows can't be saved.
 */
async function storePhoto(deps: PhotoDeps, bytes: Buffer) {
  const photo = await normalisePhoto(bytes).catch(() => {
    throw notImage();
  });
  const now = deps.clock.now();
  const main = await deps.files.save(photo.jpeg, "jpg", now);
  const thumb = await deps.files.save(photo.thumb, "jpg", now).catch(async (err: unknown) => {
    await deps.files.remove(main.storagePath);
    throw err;
  });
  return {
    now,
    discard: async () => {
      await deps.files.remove(main.storagePath);
      await deps.files.remove(thumb.storagePath);
    },
    /** The file's row and the photo's row, under `owner`, at the end of its list. */
    insert: async (
      tx: Writer,
      actorId: string,
      kind: "condition_photo" | "unit_photo",
      owner: { photoSetId: string } | { unitId: string },
      last: number | null,
    ) => {
      const fileId = newId();
      const id = newId();
      await tx.insert(files).values({
        id: fileId,
        kind,
        storagePath: main.storagePath,
        thumbPath: thumb.storagePath,
        mime: "image/jpeg",
        sizeBytes: photo.jpeg.length,
        sha256: main.sha256,
        width: photo.width,
        height: photo.height,
        uploadedBy: actorId,
        createdAt: now,
      });
      await tx.insert(photos).values({ id, ...owner, fileId, sortOrder: (last ?? -1) + 1, createdAt: now });
      return { id, fileId };
    },
  };
}

const readPhoto = async (db: Pick<Db, "select">, id: string) =>
  (
    await db
      .select(photoColumns)
      .from(photos)
      .innerJoin(files, eq(files.id, photos.fileId))
      .where(eq(photos.id, id))
  )[0];

/** FR-DOC-011: a tenancy's two photo sets, each in the order the photos were added; either may be empty. */
export async function listPhotoSets(deps: PhotoDeps, tenancyId: string) {
  await liveTenancy(deps.db, tenancyId);
  const rows = await deps.db
    .select({ ...photoColumns, kind: photoSets.kind })
    .from(photos)
    .innerJoin(photoSets, eq(photoSets.id, photos.photoSetId))
    .innerJoin(files, eq(files.id, photos.fileId))
    .where(eq(photoSets.tenancyId, tenancyId))
    .orderBy(asc(photos.sortOrder), asc(photos.createdAt));
  const pick = (kind: PhotoSetKind) => rows.filter((r) => r.kind === kind).map(({ kind: _, ...p }) => p);
  return { moveIn: pick("move_in"), moveOut: pick("move_out"), max: MAX_PHOTOS_PER_SET };
}

/**
 * FR-DOC-011/012: adds one photo to a tenancy's move-in or move-out set (the set is made on its first photo).
 * The files are written before the rows, and removed again if the rows can't be saved, e.g. because the set
 * reached 60 photos meanwhile.
 */
export async function addPhoto(
  deps: PhotoDeps,
  actorId: string,
  tenancyId: string,
  kind: PhotoSetKind,
  bytes: Buffer,
  request?: FastifyRequest,
) {
  if (!looksLikeImage(bytes)) throw notImage();
  await liveTenancy(deps.db, tenancyId);
  // A full set is said at once, before any work on the image (checked again, locked, below).
  if ((await countWhere(deps.db, inSet(tenancyId, kind))).n >= MAX_PHOTOS_PER_SET) throw limitReached();
  const stored = await storePhoto(deps, bytes);
  let id = "";
  try {
    await deps.db.transaction(async (tx) => {
      // Locked: two uploads at the same moment are counted one after the other against the limit.
      await liveTenancy(tx, tenancyId, true);
      await tx
        .insert(photoSets)
        .values({ id: newId(), tenancyId, kind, createdAt: stored.now })
        .onConflictDoNothing();
      const [set] = await tx
        .select({ id: photoSets.id })
        .from(photoSets)
        .where(and(eq(photoSets.tenancyId, tenancyId), eq(photoSets.kind, kind)));
      const stats = await countWhere(tx, eq(photos.photoSetId, set!.id));
      if (stats.n >= MAX_PHOTOS_PER_SET) throw limitReached();
      const added = await stored.insert(tx, actorId, "condition_photo", { photoSetId: set!.id }, stats.last);
      id = added.id;
      await audit(tx, {
        action: "photo.added",
        userId: actorId,
        entityType: "tenancy",
        entityId: tenancyId,
        details: { set: kind, photoId: added.id, fileId: added.fileId },
        request,
      });
    });
  } catch (err) {
    await stored.discard();
    throw err;
  }
  return readPhoto(deps.db, id);
}

/** FR-DOC-013: a unit's general photos, in the order they were added. The caller checked the unit is visible. */
export async function listUnitPhotos(deps: PhotoDeps, unitId: string) {
  const rows = await deps.db
    .select(photoColumns)
    .from(photos)
    .innerJoin(files, eq(files.id, photos.fileId))
    .where(ofUnit(unitId))
    .orderBy(asc(photos.sortOrder), asc(photos.createdAt));
  return { photos: rows, max: MAX_PHOTOS_PER_SET };
}

/** FR-DOC-013: adds one general photo to a unit (Admin), at most 60; the same checks as condition photos. */
export async function addUnitPhoto(
  deps: PhotoDeps,
  actorId: string,
  unitId: string,
  bytes: Buffer,
  request?: FastifyRequest,
) {
  if (!looksLikeImage(bytes)) throw notImage();
  await liveUnit(deps.db, unitId);
  if ((await countWhere(deps.db, ofUnit(unitId))).n >= MAX_PHOTOS_PER_SET) throw limitReached();
  const stored = await storePhoto(deps, bytes);
  let id = "";
  try {
    await deps.db.transaction(async (tx) => {
      await liveUnit(tx, unitId, true);
      const stats = await countWhere(tx, ofUnit(unitId));
      if (stats.n >= MAX_PHOTOS_PER_SET) throw limitReached();
      const added = await stored.insert(tx, actorId, "unit_photo", { unitId }, stats.last);
      id = added.id;
      await audit(tx, {
        action: "photo.added",
        userId: actorId,
        entityType: "unit",
        entityId: unitId,
        details: { photoId: added.id, fileId: added.fileId },
        request,
      });
    });
  } catch (err) {
    await stored.discard();
    throw err;
  }
  return readPhoto(deps.db, id);
}

/**
 * A photo of a live tenancy or a live unit, or 404, with what the audit log names it by: the tenancy (and set)
 * for a condition photo, the unit for a unit photo.
 */
async function livePhoto(db: Pick<Db, "select">, photoId: string) {
  const [row] = await db
    .select({
      id: photos.id,
      fileId: photos.fileId,
      caption: photos.caption,
      set: photoSets.kind,
      tenancyId: photoSets.tenancyId,
      tenancyDeleted: tenancies.deletedAt,
      unitId: photos.unitId,
      unitDeleted: units.deletedAt,
      storagePath: files.storagePath,
      thumbPath: files.thumbPath,
    })
    .from(photos)
    .innerJoin(files, eq(files.id, photos.fileId))
    .leftJoin(photoSets, eq(photoSets.id, photos.photoSetId))
    .leftJoin(tenancies, eq(tenancies.id, photoSets.tenancyId))
    .leftJoin(units, eq(units.id, photos.unitId))
    .where(eq(photos.id, photoId));
  const live = row && (row.tenancyId ? !row.tenancyDeleted : !!row.unitId && !row.unitDeleted);
  if (!row || !live) throw notFound();
  const entity = row.tenancyId
    ? { entityType: "tenancy", entityId: row.tenancyId, set: row.set }
    : { entityType: "unit", entityId: row.unitId!, set: undefined };
  return { ...row, ...entity };
}

/** Whose photo this is: a tenancy's condition photo or a unit's photo; null if there is no such photo. */
export async function photoOwner(db: Pick<Db, "select">, photoId: string) {
  const [row] = await db.select({ unitId: photos.unitId }).from(photos).where(eq(photos.id, photoId));
  if (!row) return null;
  return row.unitId ? ("unit" as const) : ("tenancy" as const);
}

/** FR-DOC-011/013: a photo's caption ("Kitchen"); an empty one is removed. */
export async function captionPhoto(
  deps: PhotoDeps,
  actorId: string,
  photoId: string,
  caption: string | null,
  request?: FastifyRequest,
) {
  const before = await livePhoto(deps.db, photoId);
  const value = caption?.trim() || null;
  // Nothing changed: nothing saved, nothing audited.
  if (value !== before.caption)
    await deps.db.transaction(async (tx) => {
      await tx.update(photos).set({ caption: value }).where(eq(photos.id, photoId));
      await audit(tx, {
        action: "photo.updated",
        userId: actorId,
        entityType: before.entityType,
        entityId: before.entityId,
        details: { photoId, caption: { from: before.caption, to: value } },
        request,
      });
    });
  return readPhoto(deps.db, photoId);
}

/**
 * Removes a photo. The file's row stays for the audit trail, marked purged; its bytes and thumbnail are deleted
 * from disk once the rows are saved.
 */
export async function removePhoto(
  deps: PhotoDeps,
  actorId: string,
  photoId: string,
  request?: FastifyRequest,
) {
  const photo = await livePhoto(deps.db, photoId);
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    // Removed at the same moment from elsewhere: "not found", and only one removal in the audit log.
    const gone = await tx.delete(photos).where(eq(photos.id, photoId)).returning({ id: photos.id });
    if (gone.length === 0) throw notFound();
    await tx.update(files).set({ purgedAt: now }).where(eq(files.id, photo.fileId));
    await audit(tx, {
      action: "photo.removed",
      userId: actorId,
      entityType: photo.entityType,
      entityId: photo.entityId,
      details: { set: photo.set, photoId, fileId: photo.fileId, caption: photo.caption },
      request,
    });
  });
  await deps.files.remove(photo.storagePath);
  if (photo.thumbPath) await deps.files.remove(photo.thumbPath);
}

/** The bytes of a stored photo (or its thumbnail), or 404 if missing or purged. */
async function openStored(
  deps: PhotoDeps,
  row: { storagePath: string; thumbPath: string | null; purgedAt: Date | null } | undefined,
  thumb: boolean,
) {
  if (!row || row.purgedAt) throw notFound();
  const stream = await deps.files.open(thumb ? (row.thumbPath ?? row.storagePath) : row.storagePath);
  if (!stream) throw notFound();
  return { stream };
}

const storedColumns = {
  storagePath: files.storagePath,
  thumbPath: files.thumbPath,
  purgedAt: files.purgedAt,
};

/** A condition photo's bytes, for an Admin (the route checks). Anything else is "not found". */
export async function openPhotoFile(deps: PhotoDeps, fileId: string, thumb: boolean) {
  const [row] = await deps.db
    .select(storedColumns)
    .from(files)
    .innerJoin(photos, eq(photos.fileId, files.id))
    .innerJoin(photoSets, eq(photoSets.id, photos.photoSetId))
    .innerJoin(tenancies, eq(tenancies.id, photoSets.tenancyId))
    .where(and(eq(files.id, fileId), eq(files.kind, "condition_photo"), isNull(tenancies.deletedAt)));
  return openStored(deps, row, thumb);
}

/**
 * FR-ACL-004: may `viewer` open this unit photo? "gone" when it was removed, or its unit or property deleted:
 * nothing to refuse, so nothing to record. "refused" when the unit is one this viewer may not see (an Agent and a
 * unit that isn't available): a real refusal, recorded by the route.
 */
export async function unitPhotoAccess(deps: PhotoDeps, viewer: Viewer, fileId: string) {
  const [row] = await deps.db
    .select({
      purgedAt: files.purgedAt,
      unitDeleted: units.deletedAt,
      propertyDeleted: properties.deletedAt,
      visible: units.id,
    })
    .from(files)
    .innerJoin(photos, eq(photos.fileId, files.id))
    .innerJoin(units, eq(units.id, photos.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(eq(files.id, fileId), eq(files.kind, "unit_photo")));
  if (!row || row.purgedAt || row.unitDeleted || row.propertyDeleted) return "gone" as const;
  const [inScope] = await deps.db
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.id, row.visible), unitScopeWithViewings(viewer)));
  return inScope ? ("ok" as const) : ("refused" as const);
}

/**
 * FR-DOC-013, FR-ACL-002: a unit photo's bytes, if `viewer` may see its unit (an Agent: only available units,
 * the same `unitScope` every unit query uses). Otherwise "not found".
 */
export async function openUnitPhotoFile(deps: PhotoDeps, viewer: Viewer, fileId: string, thumb: boolean) {
  const [row] = await deps.db
    .select(storedColumns)
    .from(files)
    .innerJoin(photos, eq(photos.fileId, files.id))
    .innerJoin(units, eq(units.id, photos.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(
      and(
        eq(files.id, fileId),
        eq(files.kind, "unit_photo"),
        isNull(units.deletedAt),
        isNull(properties.deletedAt),
        unitScopeWithViewings(viewer),
      ),
    );
  return openStored(deps, row, thumb);
}
