import type { FastifyRequest } from "fastify";
import { type PaymentInput, type RentMonthState, businessDate, rentMonthState } from "@unitkeeper/shared";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { isUniqueViolation } from "../../audit/diff.ts";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { files, payments, rentPeriods, tenancies, users } from "../../db/schema/index.ts";
import { looksLikeImage, normalisePhoto } from "../../files/images.ts";
import type { FileStore } from "../../files/store.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";

// US-20 Record a payment (FR-RENT-003 to -006, FR-DOC-014) and US-21 rent status (FR-RENT-005/007). Admin only
// (CR-006): the routes check the permission matrix before anything here runs.

export interface PaymentDeps {
  db: Db;
  clock: Clock;
  files: FileStore;
}

type Reader = Pick<Db, "select">;

/** FR-RENT-005: "due" from this many days before the due date. Business settings (US-34) will make it editable. */
export const LEAD_DAYS = 7;

const fieldRefused = (path: string, code: string) =>
  new AppError(400, "VALIDATION_FAILED", "errors.validation", { fields: [{ path, code }] });
/** FR-RENT-004: more than is still owed: the user is warned and must confirm (422, with what is owed). */
const overpayment = (remainingSen: number) =>
  new AppError(422, "OVERPAYMENT", "errors.payments.overpayment", { remainingSen });
const monthCancelled = () => new AppError(409, "PERIOD_CANCELLED", "errors.payments.periodCancelled");
const monthPaidBefore = () => new AppError(409, "PERIOD_PAID_BEFORE", "errors.payments.periodPaidBefore");
const alreadyVoided = () => new AppError(409, "ALREADY_VOIDED", "errors.payments.alreadyVoided");
const keyReused = () => new AppError(409, "IDEMPOTENCY_KEY_REUSED", "errors.payments.keyReused");
const notImage = () =>
  new AppError(400, "FILE_NOT_IMAGE", "errors.files.notImage", {
    fields: [{ path: "file", code: "not_image" }],
  });

/** The sum of a month's payments that aren't voided (FR-RENT-006: voided ones leave every total). */
const paidSum = sql<number>`coalesce(sum(${payments.amountSen}) filter (where ${payments.voidedAt} is null), 0)::int`;

const voider = alias(users, "voider");
const paymentColumns = {
  id: payments.id,
  rentPeriodId: payments.rentPeriodId,
  amountSen: payments.amountSen,
  paidOn: payments.paidOn,
  method: payments.method,
  methodNote: payments.methodNote,
  reference: payments.reference,
  receiptFileId: payments.receiptFileId,
  recordedBy: users.displayName,
  createdAt: payments.createdAt,
  voidedAt: payments.voidedAt,
  voidedBy: voider.displayName,
  voidReason: payments.voidReason,
};

/** Payments of these rent months, oldest first, voided ones included (they stay on record, marked). */
export async function paymentsOf(db: Reader, periodIds: string[]) {
  if (periodIds.length === 0) return [];
  return db
    .select(paymentColumns)
    .from(payments)
    .innerJoin(users, eq(users.id, payments.recordedBy))
    .leftJoin(voider, eq(voider.id, payments.voidedBy))
    .where(inArray(payments.rentPeriodId, periodIds))
    .orderBy(asc(payments.paidOn), asc(payments.createdAt));
}

/** What has been paid towards each of these rent months (voided payments left out). */
export async function paidByPeriod(db: Reader, periodIds: string[]) {
  const paid = new Map<string, number>();
  if (periodIds.length === 0) return paid;
  const rows = await db
    .select({ id: payments.rentPeriodId, paidSen: paidSum })
    .from(payments)
    .where(inArray(payments.rentPeriodId, periodIds))
    .groupBy(payments.rentPeriodId);
  for (const r of rows) paid.set(r.id, r.paidSen);
  return paid;
}

/** A rent month as the API shows it: its row plus FR-RENT-005/007's status, paid, owed and days overdue. */
export type RentMonthView<T> = T & RentMonthState;
export const withState = <
  T extends { dueDate: string; amountSen: number; isMigrated: boolean; cancelledAt: Date | null },
>(
  month: T,
  paidSen: number,
  today: string,
): RentMonthView<T> => ({
  ...month,
  ...rentMonthState(
    { ...month, paidSen, migrated: month.isMigrated, cancelled: month.cancelledAt !== null },
    today,
    LEAD_DAYS,
  ),
});

/** One rent month of a live tenancy (locked when recording), or 404. */
async function liveMonth(db: Reader, id: string, lock = false) {
  const query = db
    .select({
      id: rentPeriods.id,
      tenancyId: rentPeriods.tenancyId,
      periodNo: rentPeriods.periodNo,
      dueDate: rentPeriods.dueDate,
      amountSen: rentPeriods.amountSen,
      isMigrated: rentPeriods.isMigrated,
      cancelledAt: rentPeriods.cancelledAt,
    })
    .from(rentPeriods)
    .innerJoin(tenancies, eq(tenancies.id, rentPeriods.tenancyId))
    .where(and(eq(rentPeriods.id, id), isNull(tenancies.deletedAt)));
  const [row] = lock ? await query.for("update", { of: rentPeriods }) : await query;
  if (!row) throw notFound();
  return row;
}

async function monthView(db: Reader, id: string, today: string) {
  const month = await liveMonth(db, id);
  const paid = await paidByPeriod(db, [id]);
  return withState(month, paid.get(id) ?? 0, today);
}

async function onePayment(db: Reader, id: string) {
  const [row] = await db
    .select(paymentColumns)
    .from(payments)
    .innerJoin(users, eq(users.id, payments.recordedBy))
    .leftJoin(voider, eq(voider.id, payments.voidedBy))
    .where(eq(payments.id, id));
  if (!row) throw notFound();
  return row;
}

/**
 * FR-RENT-003/004: records a payment against one rent month and returns it with the month's new status. Refused:
 * a date after today in Malaysia, a cancelled month, a month paid before UnitKeeper; more than is still owed
 * needs `confirmOverpayment` (422 OVERPAYMENT otherwise). The month is locked, so two payments at once are
 * counted one after the other. With an Idempotency-Key, sending the same submit again returns the first payment.
 */
export async function recordPayment(
  deps: PaymentDeps,
  actorId: string,
  periodId: string,
  input: PaymentInput,
  idempotencyKey: string | undefined,
  request?: FastifyRequest,
) {
  const today = businessDate(deps.clock.now());
  if (idempotencyKey) {
    const again = await sameSubmit(deps.db, idempotencyKey, periodId, today);
    if (again) return again;
  }
  if (input.paidOn > today) throw fieldRefused("paidOn", "future");
  const id = newId();
  try {
    await deps.db.transaction(async (tx) => {
      const month = await liveMonth(tx, periodId, true);
      if (month.cancelledAt) throw monthCancelled();
      if (month.isMigrated) throw monthPaidBefore();
      const paid = (await paidByPeriod(tx, [periodId])).get(periodId) ?? 0;
      const remaining = Math.max(0, month.amountSen - paid);
      if (input.amountSen > remaining && !input.confirmOverpayment) throw overpayment(remaining);
      await tx.insert(payments).values({
        id,
        rentPeriodId: periodId,
        amountSen: input.amountSen,
        paidOn: input.paidOn,
        method: input.method,
        methodNote: input.methodNote ?? null,
        reference: input.reference ?? null,
        idempotencyKey: idempotencyKey ?? null,
        recordedBy: actorId,
        createdAt: deps.clock.now(),
      });
      await audit(tx, {
        action: "payment.recorded",
        userId: actorId,
        entityType: "payment",
        entityId: id,
        // Amounts and dates only: a note or reference can hold anything, so the log says only whether one is set.
        details: {
          tenancyId: month.tenancyId,
          periodNo: month.periodNo,
          amountSen: input.amountSen,
          paidOn: input.paidOn,
          method: input.method,
          methodNote: !!input.methodNote,
          reference: !!input.reference,
          overpayment: input.amountSen > remaining,
        },
        request,
      });
    });
  } catch (err) {
    // The same submit, sent twice at the same moment: the database let one through; return that one.
    if (idempotencyKey && isUniqueViolation(err, "payments_idempotency_key")) {
      const again = await sameSubmit(deps.db, idempotencyKey, periodId, today);
      if (again) return again;
    }
    throw err;
  }
  return { payment: await onePayment(deps.db, id), rentPeriod: await monthView(deps.db, periodId, today) };
}

/** The payment an earlier submit with this key created, or undefined; a key used for another month is refused. */
async function sameSubmit(db: Reader, key: string, periodId: string, today: string) {
  const [earlier] = await db
    .select({ id: payments.id, rentPeriodId: payments.rentPeriodId })
    .from(payments)
    .where(eq(payments.idempotencyKey, key));
  if (!earlier) return undefined;
  if (earlier.rentPeriodId !== periodId) throw keyReused();
  return { payment: await onePayment(db, earlier.id), rentPeriod: await monthView(db, periodId, today) };
}

/** FR-RENT-006: voids a payment entered in error. It stays on record, marked, and leaves the month's totals. */
export async function voidPayment(
  deps: PaymentDeps,
  actorId: string,
  paymentId: string,
  reason: string,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  let periodId = "";
  await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: payments.id,
        rentPeriodId: payments.rentPeriodId,
        amountSen: payments.amountSen,
        voidedAt: payments.voidedAt,
        tenancyId: rentPeriods.tenancyId,
      })
      .from(payments)
      .innerJoin(rentPeriods, eq(rentPeriods.id, payments.rentPeriodId))
      .innerJoin(tenancies, eq(tenancies.id, rentPeriods.tenancyId))
      .where(and(eq(payments.id, paymentId), isNull(tenancies.deletedAt)))
      .for("update", { of: payments });
    if (!row) throw notFound();
    if (row.voidedAt) throw alreadyVoided();
    periodId = row.rentPeriodId;
    await tx
      .update(payments)
      .set({ voidedAt: now, voidedBy: actorId, voidReason: reason })
      .where(eq(payments.id, paymentId));
    await audit(tx, {
      action: "payment.voided",
      userId: actorId,
      entityType: "payment",
      entityId: paymentId,
      details: { tenancyId: row.tenancyId, amountSen: row.amountSen, reason },
      request,
    });
  });
  return {
    payment: await onePayment(deps.db, paymentId),
    rentPeriod: await monthView(deps.db, periodId, businessDate(now)),
  };
}

/**
 * FR-DOC-014: a receipt or proof-of-payment photo, checked and re-encoded like every photo (no EXIF/GPS, 2048 px).
 * A new one replaces the old, whose bytes are removed (its file row stays, marked purged, for the audit trail).
 */
export async function addReceipt(
  deps: PaymentDeps,
  actorId: string,
  paymentId: string,
  bytes: Buffer,
  request?: FastifyRequest,
) {
  if (!looksLikeImage(bytes)) throw notImage();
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
  let old: { storagePath: string; thumbPath: string | null; id: string } | undefined;
  try {
    await deps.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          receiptFileId: payments.receiptFileId,
          voidedAt: payments.voidedAt,
          tenancyId: rentPeriods.tenancyId,
        })
        .from(payments)
        .innerJoin(rentPeriods, eq(rentPeriods.id, payments.rentPeriodId))
        .innerJoin(tenancies, eq(tenancies.id, rentPeriods.tenancyId))
        .where(and(eq(payments.id, paymentId), isNull(tenancies.deletedAt)))
        .for("update", { of: payments });
      if (!row) throw notFound();
      // A voided payment stays as it was: its receipt belongs on the payment that replaced it.
      if (row.voidedAt) throw alreadyVoided();
      if (row.receiptFileId) {
        [old] = await tx
          .select({ id: files.id, storagePath: files.storagePath, thumbPath: files.thumbPath })
          .from(files)
          .where(eq(files.id, row.receiptFileId));
        await tx.update(files).set({ purgedAt: now }).where(eq(files.id, row.receiptFileId));
      }
      await tx.insert(files).values({
        id: fileId,
        kind: "receipt",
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
      await tx.update(payments).set({ receiptFileId: fileId }).where(eq(payments.id, paymentId));
      await audit(tx, {
        action: "payment.receipt_added",
        userId: actorId,
        entityType: "payment",
        entityId: paymentId,
        details: { tenancyId: row.tenancyId, fileId, replaced: old?.id ?? null },
        request,
      });
    });
  } catch (err) {
    await deps.files.remove(main.storagePath);
    await deps.files.remove(thumb.storagePath);
    throw err;
  }
  if (old) {
    await deps.files.remove(old.storagePath);
    if (old.thumbPath) await deps.files.remove(old.thumbPath);
  }
  return { payment: await onePayment(deps.db, paymentId) };
}

/** A receipt's bytes (or thumbnail), for an Admin (the route checks); anything else is "not found". */
export async function openReceiptFile(deps: PaymentDeps, fileId: string, thumb: boolean) {
  const [row] = await deps.db
    .select({ storagePath: files.storagePath, thumbPath: files.thumbPath, purgedAt: files.purgedAt })
    .from(files)
    .innerJoin(payments, eq(payments.receiptFileId, files.id))
    .innerJoin(rentPeriods, eq(rentPeriods.id, payments.rentPeriodId))
    .innerJoin(tenancies, eq(tenancies.id, rentPeriods.tenancyId))
    .where(and(eq(files.id, fileId), eq(files.kind, "receipt"), isNull(tenancies.deletedAt)));
  if (!row || row.purgedAt) throw notFound();
  const stream = await deps.files.open(thumb ? (row.thumbPath ?? row.storagePath) : row.storagePath);
  if (!stream) throw notFound();
  return { stream };
}
