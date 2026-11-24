import type { FastifyRequest } from "fastify";
import { and, desc, eq, isNull, max } from "drizzle-orm";
import { isUniqueViolation } from "../../audit/diff.ts";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { agreementVersions, files, tenancies, users } from "../../db/schema/index.ts";
import type { FileStore } from "../../files/store.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";

// US-16 Upload an agreement PDF (FR-DOC-001 to -003). Admin-only (CR-004, CR-006): the routes check the
// permission matrix before anything here runs.

export interface AgreementDeps {
  db: Db;
  clock: Clock;
  files: FileStore;
}

/** FR-DOC-001: agreements are PDFs of at most 20 MB. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

const notPdf = () =>
  new AppError(400, "FILE_NOT_PDF", "errors.files.notPdf", { fields: [{ path: "file", code: "not_pdf" }] });
const versionTaken = () => new AppError(409, "VERSION_CONFLICT", "errors.files.versionConflict");

/**
 * FR-DOC-002: a PDF by its content, not its name: the `%PDF-` signature, which the PDF standard allows anywhere
 * in the first 1024 bytes. An image or a program renamed to ".pdf" doesn't have it.
 */
export const looksLikePdf = (bytes: Buffer) =>
  bytes.length > 5 && bytes.subarray(0, 1024).includes(Buffer.from("%PDF-"));

const versionColumns = {
  id: agreementVersions.id,
  version: agreementVersions.version,
  fileId: agreementVersions.fileId,
  source: agreementVersions.source,
  pageCount: agreementVersions.pageCount,
  sizeBytes: files.sizeBytes,
  uploadedBy: users.displayName,
  createdAt: agreementVersions.createdAt,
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

/** FR-DOC-001: every version of a tenancy's agreement, newest first, with who uploaded it and when. */
export async function listAgreements(deps: AgreementDeps, tenancyId: string) {
  await liveTenancy(deps.db, tenancyId);
  return deps.db
    .select(versionColumns)
    .from(agreementVersions)
    .innerJoin(files, eq(files.id, agreementVersions.fileId))
    .innerJoin(users, eq(users.id, agreementVersions.uploadedBy))
    .where(eq(agreementVersions.tenancyId, tenancyId))
    .orderBy(desc(agreementVersions.version));
}

/**
 * FR-DOC-001/002: stores a PDF as the tenancy's next agreement version (1, 2, …). Earlier versions are kept.
 * The bytes are checked by content first; they are written to disk before the rows, and removed again if the
 * rows can't be saved, so no row ever points at a missing file.
 */
export async function uploadAgreement(
  deps: AgreementDeps,
  actorId: string,
  tenancyId: string,
  input: { bytes: Buffer; source: "upload" | "scan"; pageCount?: number },
  request?: FastifyRequest,
) {
  if (!looksLikePdf(input.bytes)) throw notPdf();
  await liveTenancy(deps.db, tenancyId);
  const now = deps.clock.now();
  const stored = await deps.files.save(input.bytes, "pdf", now);
  const fileId = newId();
  const id = newId();
  try {
    await deps.db.transaction(async (tx) => {
      // Locked: two uploads at the same moment take versions one after the other.
      await liveTenancy(tx, tenancyId, true);
      const [last] = await tx
        .select({ version: max(agreementVersions.version) })
        .from(agreementVersions)
        .where(eq(agreementVersions.tenancyId, tenancyId));
      const version = (last?.version ?? 0) + 1;
      await tx.insert(files).values({
        id: fileId,
        kind: "agreement",
        storagePath: stored.storagePath,
        mime: "application/pdf",
        sizeBytes: input.bytes.length,
        sha256: stored.sha256,
        uploadedBy: actorId,
        createdAt: now,
      });
      await tx.insert(agreementVersions).values({
        id,
        tenancyId,
        version,
        fileId,
        source: input.source,
        pageCount: input.pageCount ?? null,
        uploadedBy: actorId,
        createdAt: now,
      });
      await audit(tx, {
        action: "agreement.uploaded",
        userId: actorId,
        entityType: "tenancy",
        entityId: tenancyId,
        details: { version, fileId, source: input.source, sizeBytes: input.bytes.length },
        request,
      });
    });
  } catch (err) {
    await deps.files.remove(stored.storagePath);
    if (isUniqueViolation(err, "agreement_versions_tenancy_version")) throw versionTaken();
    throw err;
  }
  const [row] = await deps.db
    .select(versionColumns)
    .from(agreementVersions)
    .innerJoin(files, eq(files.id, agreementVersions.fileId))
    .innerJoin(users, eq(users.id, agreementVersions.uploadedBy))
    .where(eq(agreementVersions.id, id));
  return row;
}

/**
 * FR-DOC-003: an agreement file, for an Admin who asked to see it. Every view is recorded. A file that isn't an
 * agreement of a live tenancy is "not found" (photos and receipts join with their stories).
 */
export async function openAgreementFile(
  deps: AgreementDeps,
  actorId: string,
  fileId: string,
  request?: FastifyRequest,
) {
  const [row] = await deps.db
    .select({
      storagePath: files.storagePath,
      purgedAt: files.purgedAt,
      tenancyId: agreementVersions.tenancyId,
      version: agreementVersions.version,
    })
    .from(files)
    .innerJoin(agreementVersions, eq(agreementVersions.fileId, files.id))
    .innerJoin(tenancies, eq(tenancies.id, agreementVersions.tenancyId))
    .where(and(eq(files.id, fileId), eq(files.kind, "agreement"), isNull(tenancies.deletedAt)));
  if (!row || row.purgedAt) throw notFound();
  const stream = await deps.files.open(row.storagePath);
  if (!stream) throw notFound();
  await audit(deps.db, {
    action: "agreement.viewed",
    userId: actorId,
    entityType: "tenancy",
    entityId: row.tenancyId,
    details: { version: row.version, fileId },
    request,
  });
  return { stream, filename: `agreement-v${row.version}.pdf` };
}
