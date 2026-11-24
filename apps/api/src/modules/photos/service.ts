import type { FastifyRequest } from "fastify";
import { and, asc, count, eq, isNull, max } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { files, photoSets, photos, tenancies } from "../../db/schema/index.ts";
import { looksLikeImage, normalisePhoto } from "../../files/images.ts";
import type { FileStore } from "../../files/store.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";

// US-18 Condition photos (FR-DOC-011/012, NFR-PRIV-003, NFR-CMP-002). Admin-only (CR-004, CR-006): the routes
// check the permission matrix before anything here runs. Both sets are optional (BR-10): nothing asks for them.

export interface PhotoDeps {
  db: Db;
  clock: Clock;
  files: FileStore;
}

export type PhotoSetKind = "move_in" | "move_out";

/** FR-DOC-011: at most 60 photos in each set. */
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

async function setSize(db: Pick<Db, "select">, tenancyId: string, kind: PhotoSetKind) {
  const [row] = await db
    .select({ n: count() })
    .from(photos)
    .innerJoin(photoSets, eq(photoSets.id, photos.photoSetId))
    .where(and(eq(photoSets.tenancyId, tenancyId), eq(photoSets.kind, kind)));
  return row?.n ?? 0;
}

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
 * The bytes are checked and re-encoded first (no GPS kept); the files are written before the rows, and removed
 * again if the rows can't be saved, e.g. because the set reached 60 photos meanwhile.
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
  if ((await setSize(deps.db, tenancyId, kind)) >= MAX_PHOTOS_PER_SET) throw limitReached();
  const photo = await normalisePhoto(bytes).catch(() => {
    throw notImage();
  });
  const now = deps.clock.now();
  const main = await deps.files.save(photo.jpeg, "jpg", now);
  const thumb = await deps.files.save(photo.thumb, "jpg", now).catch(async (err: unknown) => {
    await deps.files.remove(main.storagePath);
    throw err;
  });
  const fileId = newId();
  const id = newId();
  try {
    await deps.db.transaction(async (tx) => {
      // Locked: two uploads at the same moment are counted one after the other against the limit.
      await liveTenancy(tx, tenancyId, true);
      await tx
        .insert(photoSets)
        .values({ id: newId(), tenancyId, kind, createdAt: now })
        .onConflictDoNothing();
      const [set] = await tx
        .select({ id: photoSets.id })
        .from(photoSets)
        .where(and(eq(photoSets.tenancyId, tenancyId), eq(photoSets.kind, kind)));
      const [stats] = await tx
        .select({ n: count(), last: max(photos.sortOrder) })
        .from(photos)
        .where(eq(photos.photoSetId, set!.id));
      if ((stats?.n ?? 0) >= MAX_PHOTOS_PER_SET) throw limitReached();
      await tx.insert(files).values({
        id: fileId,
        kind: "condition_photo",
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
      await tx.insert(photos).values({
        id,
        photoSetId: set!.id,
        fileId,
        sortOrder: (stats?.last ?? -1) + 1,
        createdAt: now,
      });
      await audit(tx, {
        action: "photo.added",
        userId: actorId,
        entityType: "tenancy",
        entityId: tenancyId,
        details: { set: kind, photoId: id, fileId },
        request,
      });
    });
  } catch (err) {
    await deps.files.remove(main.storagePath);
    await deps.files.remove(thumb.storagePath);
    throw err;
  }
  const [row] = await deps.db
    .select(photoColumns)
    .from(photos)
    .innerJoin(files, eq(files.id, photos.fileId))
    .where(eq(photos.id, id));
  return row;
}

/** A condition photo of a live tenancy, or 404. */
async function conditionPhoto(db: Pick<Db, "select">, photoId: string) {
  const [row] = await db
    .select({
      id: photos.id,
      fileId: photos.fileId,
      caption: photos.caption,
      kind: photoSets.kind,
      tenancyId: photoSets.tenancyId,
      storagePath: files.storagePath,
      thumbPath: files.thumbPath,
    })
    .from(photos)
    .innerJoin(photoSets, eq(photoSets.id, photos.photoSetId))
    .innerJoin(tenancies, eq(tenancies.id, photoSets.tenancyId))
    .innerJoin(files, eq(files.id, photos.fileId))
    .where(and(eq(photos.id, photoId), isNull(tenancies.deletedAt)));
  if (!row) throw notFound();
  return row;
}

/** FR-DOC-011: a photo's caption ("Kitchen"); an empty one is removed. */
export async function captionPhoto(
  deps: PhotoDeps,
  actorId: string,
  photoId: string,
  caption: string | null,
  request?: FastifyRequest,
) {
  const before = await conditionPhoto(deps.db, photoId);
  const value = caption?.trim() || null;
  // Nothing changed: nothing saved, nothing audited.
  if (value !== before.caption)
    await deps.db.transaction(async (tx) => {
      await tx.update(photos).set({ caption: value }).where(eq(photos.id, photoId));
      await audit(tx, {
        action: "photo.updated",
        userId: actorId,
        entityType: "tenancy",
        entityId: before.tenancyId,
        details: { photoId, caption: { from: before.caption, to: value } },
        request,
      });
    });
  const [row] = await deps.db
    .select(photoColumns)
    .from(photos)
    .innerJoin(files, eq(files.id, photos.fileId))
    .where(eq(photos.id, photoId));
  return row;
}

/**
 * Removes a photo from its set. The file's row stays for the audit trail, marked purged; its bytes and thumbnail
 * are deleted from disk once the rows are saved.
 */
export async function removePhoto(
  deps: PhotoDeps,
  actorId: string,
  photoId: string,
  request?: FastifyRequest,
) {
  const photo = await conditionPhoto(deps.db, photoId);
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    // Removed at the same moment from elsewhere: "not found", and only one removal in the audit log.
    const gone = await tx.delete(photos).where(eq(photos.id, photoId)).returning({ id: photos.id });
    if (gone.length === 0) throw notFound();
    await tx.update(files).set({ purgedAt: now }).where(eq(files.id, photo.fileId));
    await audit(tx, {
      action: "photo.removed",
      userId: actorId,
      entityType: "tenancy",
      entityId: photo.tenancyId,
      details: { set: photo.kind, photoId, fileId: photo.fileId, caption: photo.caption },
      request,
    });
  });
  await deps.files.remove(photo.storagePath);
  if (photo.thumbPath) await deps.files.remove(photo.thumbPath);
}

/** A condition photo's bytes (or its thumbnail), for an Admin. Anything else is "not found". */
export async function openPhotoFile(deps: PhotoDeps, fileId: string, thumb: boolean) {
  const [row] = await deps.db
    .select({ storagePath: files.storagePath, thumbPath: files.thumbPath, purgedAt: files.purgedAt })
    .from(files)
    .innerJoin(photos, eq(photos.fileId, files.id))
    .innerJoin(photoSets, eq(photoSets.id, photos.photoSetId))
    .innerJoin(tenancies, eq(tenancies.id, photoSets.tenancyId))
    .where(and(eq(files.id, fileId), eq(files.kind, "condition_photo"), isNull(tenancies.deletedAt)));
  if (!row || row.purgedAt) throw notFound();
  const path = thumb ? (row.thumbPath ?? row.storagePath) : row.storagePath;
  const stream = await deps.files.open(path);
  if (!stream) throw notFound();
  return { stream };
}
