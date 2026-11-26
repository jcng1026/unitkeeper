import type { FastifyRequest } from "fastify";
import {
  type DepositData,
  type RentAmendmentInput,
  type TenancyClose,
  type TenancyInput,
  type TenancyRenew,
  addDays,
  businessDate,
  isMigrated,
  maskIdNumber,
  paidUpToProblem,
  rentForPeriod,
  rentPeriods as periodDates,
  tenancyStatus,
} from "@unitkeeper/shared";
import { type SQL, and, asc, desc, eq, gt, gte, isNull } from "drizzle-orm";
import { changedFields, isUniqueViolation } from "../../audit/diff.ts";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import {
  deposits,
  payments,
  properties,
  rentAmendments,
  rentPeriods,
  renters,
  tenancies,
  units,
  users,
} from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";
import { paidByPeriod, paymentsOf, withState } from "../payments/service.ts";
import { occupyIfStarted, settleAfterDeletedTenancy, settleAfterMoveOut } from "./occupy.ts";

// US-12 Create a tenancy (FR-TEN-001 to -005, FR-RENT-001/002, FR-PROP-004) and US-14 close, renew and amend
// (FR-TEN-006, -008, -009), US-15 deposits (FR-TEN-010). Admin-only (CR-006): the routes check the permission matrix before anything here runs.

export interface TenancyDeps {
  db: Db;
  clock: Clock;
}

const unitUnavailable = () => new AppError(409, "UNIT_UNAVAILABLE", "errors.tenancies.unitUnavailable");
const overlap = () => new AppError(409, "TENANCY_OVERLAP", "errors.tenancies.overlap");
const closed = () => new AppError(409, "TENANCY_CLOSED", "errors.tenancies.closed");
const alreadyRenewed = () => new AppError(409, "ALREADY_RENEWED", "errors.tenancies.alreadyRenewed");
/** Ending a renewed tenancy early would leave its renewal starting after the renter left: end the renewal instead. */
const renewedCantEndEarly = () => new AppError(409, "TENANCY_RENEWED", "errors.tenancies.renewed");
/** FR-TEN-009: months already paid keep their amount (paid before UnitKeeper, or with payments recorded). */
const monthsPaid = () => new AppError(409, "MONTHS_PAID", "errors.tenancies.monthsPaid");
/** FR-TEN-006: a move-out can't cancel months that have payments: void (or refund and void) them first. */
const paidAfterMoveOut = () => new AppError(409, "PAID_AFTER_MOVE_OUT", "errors.tenancies.paidAfterMoveOut");
/** CR-008, FR-RENT-006: payments are never deleted, so a tenancy with payments isn't either. */
const hasPayments = () => new AppError(409, "TENANCY_HAS_PAYMENTS", "errors.tenancies.hasPayments");

/** Whether any payment that isn't voided is recorded against these rent months. */
async function anyPaid(db: Pick<Db, "select">, where: SQL | undefined) {
  const [row] = await db
    .select({ id: payments.id })
    .from(payments)
    .innerJoin(rentPeriods, eq(rentPeriods.id, payments.rentPeriodId))
    .where(and(isNull(payments.voidedAt), where))
    .limit(1);
  return !!row;
}
const amendmentExists = () => new AppError(409, "AMENDMENT_EXISTS", "errors.tenancies.amendmentExists");
const fieldRefused = (path: string, code: string) =>
  new AppError(400, "VALIDATION_FAILED", "errors.validation", { fields: [{ path, code }] });
/** FR-TEN-005: "rent paid up to" is missing (a past start), not allowed (a future one) or outside the tenancy. */
const paidUpToRefused = (code: string) =>
  new AppError(400, "VALIDATION_FAILED", "errors.validation", { fields: [{ path: "paidUpTo", code }] });

/** PostgreSQL refused a row because of an EXCLUDE constraint (error 23P01): here, overlapping tenancies. */
const isExclusionViolation = (err: unknown) => {
  const e = ((err as { cause?: unknown } | null)?.cause ?? err) as { code?: string } | null;
  return e?.code === "23P01";
};

const summaryColumns = {
  id: tenancies.id,
  unitId: tenancies.unitId,
  unitNumber: units.unitNumber,
  propertyName: properties.name,
  renterId: tenancies.renterId,
  renterName: renters.fullName,
  renterIdType: renters.idType,
  renterIdLast4: renters.idLast4,
  startDate: tenancies.startDate,
  endDate: tenancies.endDate,
  durationMonths: tenancies.durationMonths,
  monthlyRentSen: tenancies.initialRentSen,
  moveOutDate: tenancies.moveOutDate,
};

type SummaryRow = {
  [K in keyof typeof summaryColumns]: (typeof summaryColumns)[K]["_"]["data"] | null;
};

/** Adds the derived status (FR-TEN-004) and shows the renter's ID masked, never in full (FR-RNT-004). */
function shaped(row: SummaryRow, today: string) {
  const { renterIdType, renterIdLast4, endDate, ...rest } = row;
  const end = endDate ?? "";
  return {
    ...rest,
    endDate: end,
    renterIdMasked: renterIdType && renterIdLast4 ? maskIdNumber(renterIdType, renterIdLast4) : null,
    status: tenancyStatus(
      { startDate: row.startDate ?? "", endDate: end, moveOutDate: row.moveOutDate },
      today,
    ),
  };
}

async function summaries(deps: TenancyDeps, where: SQL | undefined) {
  const rows = await deps.db
    .select(summaryColumns)
    .from(tenancies)
    .innerJoin(units, eq(units.id, tenancies.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .innerJoin(renters, eq(renters.id, tenancies.renterId))
    .where(and(isNull(tenancies.deletedAt), where))
    .orderBy(desc(tenancies.startDate));
  const today = businessDate(deps.clock.now());
  return rows.map((r) => shaped(r, today));
}

/** A unit's or a renter's tenancies, newest first (unit page, FR-RNT-005 renter history). */
export const listTenancies = (deps: TenancyDeps, filter: { unitId?: string; renterId?: string }) =>
  summaries(
    deps,
    and(
      filter.unitId ? eq(tenancies.unitId, filter.unitId) : undefined,
      filter.renterId ? eq(tenancies.renterId, filter.renterId) : undefined,
    ),
  );

/** One tenancy with its notes and every rent period (FR-RENT-001). */
export async function getTenancy(deps: TenancyDeps, id: string) {
  const [summary] = await summaries(deps, eq(tenancies.id, id));
  if (!summary) throw notFound();
  const [extra] = await deps.db
    .select({
      occupantsNote: tenancies.occupantsNote,
      notes: tenancies.notes,
      paidUpTo: tenancies.paidUpTo,
      renewedFromId: tenancies.renewedFromId,
      createdAt: tenancies.createdAt,
    })
    .from(tenancies)
    .where(eq(tenancies.id, id));
  // FR-TEN-008: the renewal that follows this tenancy, if any.
  const [renewal] = await deps.db
    .select({ id: tenancies.id })
    .from(tenancies)
    .where(and(eq(tenancies.renewedFromId, id), isNull(tenancies.deletedAt)));
  const amendments = await deps.db
    .select({
      id: rentAmendments.id,
      effectivePeriodNo: rentAmendments.effectivePeriodNo,
      monthlyRentSen: rentAmendments.monthlyRentSen,
      reason: rentAmendments.reason,
      createdAt: rentAmendments.createdAt,
      createdBy: users.displayName,
    })
    .from(rentAmendments)
    .innerJoin(users, eq(users.id, rentAmendments.createdBy))
    .where(eq(rentAmendments.tenancyId, id))
    .orderBy(asc(rentAmendments.effectivePeriodNo));
  const rows = await deps.db
    .select({
      id: rentPeriods.id,
      periodNo: rentPeriods.periodNo,
      dueDate: rentPeriods.dueDate,
      amountSen: rentPeriods.amountSen,
      isMigrated: rentPeriods.isMigrated,
      cancelledAt: rentPeriods.cancelledAt,
    })
    .from(rentPeriods)
    .where(eq(rentPeriods.tenancyId, id))
    .orderBy(asc(rentPeriods.periodNo));
  // US-21 (FR-RENT-005/007): each month's status, paid, owed and days overdue; US-20: its payments.
  const ids = rows.map((r) => r.id);
  const [paid, recorded] = await Promise.all([paidByPeriod(deps.db, ids), paymentsOf(deps.db, ids)]);
  const today = businessDate(deps.clock.now());
  const periods = rows.map((r) => ({
    ...withState(r, paid.get(r.id) ?? 0, today),
    payments: recorded.filter((p) => p.rentPeriodId === r.id).map(({ rentPeriodId: _, ...p }) => p),
  }));
  return {
    ...summary,
    ...extra,
    renewedById: renewal?.id ?? null,
    amendments,
    deposits: await depositsOf(deps.db, id),
    periods,
  };
}

/**
 * FR-TEN-001 to -003, -005, FR-RENT-001/002: saves the tenancy and its rent periods together, and marks the
 * unit Occupied straight away if it has already started (FR-PROP-004; later starts are the nightly job's). An
 * existing tenant (start before today) says how far rent was paid: those months are created as paid, labelled
 * migrated, with no payment records, so reminders only ever cover the months after.
 */
export async function createTenancy(
  deps: TenancyDeps,
  actorId: string,
  input: TenancyInput,
  request?: FastifyRequest,
  renewedFromId?: string,
) {
  const now = deps.clock.now();
  const today = businessDate(now);
  const problem = paidUpToProblem(input, today);
  if (problem) throw paidUpToRefused(problem);
  const periods = periodDates(input.startDate, input.durationMonths).map((p) => ({
    ...p,
    isMigrated: isMigrated(p.dueDate, input.paidUpTo),
  }));
  const id = newId();
  try {
    await deps.db.transaction(async (tx) => {
      // Locked, so a status change can't slip in between this check and the insert.
      const [unit] = await tx
        .select({ status: units.status })
        .from(units)
        .where(and(eq(units.id, input.unitId), isNull(units.deletedAt)))
        .for("update");
      if (!unit) throw notFound();
      if (unit.status === "unavailable") throw unitUnavailable();
      // Share-locked, so the renter can't be deleted between this check and the insert (CR-008).
      const [renter] = await tx
        .select({ id: renters.id })
        .from(renters)
        .where(and(eq(renters.id, input.renterId), isNull(renters.deletedAt), isNull(renters.purgedAt)))
        .for("share");
      if (!renter) throw notFound();
      // A renewal: lock the tenancy it renews and check again here, so a move-out recorded at the same moment
      // can't slip between the check and the insert (closeTenancy locks the same row).
      if (renewedFromId) {
        const renewed = await lockedTenancy(tx, renewedFromId);
        if (renewed.moveOutDate) throw closed();
      }

      await tx.insert(tenancies).values({
        id,
        unitId: input.unitId,
        renterId: input.renterId,
        startDate: input.startDate,
        durationMonths: input.durationMonths,
        initialRentSen: input.monthlyRentSen,
        occupantsNote: input.occupantsNote ?? null,
        notes: input.notes ?? null,
        renewedFromId: renewedFromId ?? null,
        // Stored as the due date of the last month paid before UnitKeeper (database design).
        paidUpTo: periods.filter((p) => p.isMigrated).at(-1)?.dueDate ?? null,
        createdBy: actorId,
      });
      await tx.insert(rentPeriods).values(
        periods.map((p) => ({
          id: newId(),
          tenancyId: id,
          periodNo: p.periodNo,
          dueDate: p.dueDate,
          amountSen: input.monthlyRentSen,
          isMigrated: p.isMigrated,
        })),
      );
      await audit(tx, {
        action: "tenancy.created",
        userId: actorId,
        entityType: "tenancy",
        entityId: id,
        // The renter by id only: no personal data in other entities' audit details (database design §2).
        details: {
          unitId: input.unitId,
          renterId: input.renterId,
          startDate: input.startDate,
          durationMonths: input.durationMonths,
          monthlyRentSen: input.monthlyRentSen,
          paidUpTo: input.paidUpTo ?? null,
          ...(renewedFromId ? { renewedFromId } : {}),
        },
        request,
      });
      if (input.startDate <= today) await occupyIfStarted(tx, input.unitId, today, now);
    });
  } catch (err) {
    if (isExclusionViolation(err)) throw overlap();
    // Two renewals of one tenancy at the same moment: the database lets only one through.
    if (isUniqueViolation(err, "tenancies_renewed_from_id_unique")) throw alreadyRenewed();
    throw err;
  }
  return getTenancy(deps, id);
}

/** A live tenancy row, locked for this transaction; 404 if it doesn't exist. */
async function lockedTenancy(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], id: string) {
  const [row] = await tx
    .select()
    .from(tenancies)
    .where(and(eq(tenancies.id, id), isNull(tenancies.deletedAt)))
    .for("update");
  if (!row) throw notFound();
  return row;
}

/**
 * FR-TEN-006: records the move-out. Months due after the move-out date are cancelled; the unit becomes Vacant
 * (or Occupied, if a renewal or a new renter already lives there) once the move-out date has come: at once for
 * today or earlier, else in the nightly job.
 */
export async function closeTenancy(
  deps: TenancyDeps,
  actorId: string,
  id: string,
  input: TenancyClose,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  const today = businessDate(now);
  try {
    await deps.db.transaction(async (tx) => {
      const t = await lockedTenancy(tx, id);
      if (t.moveOutDate) throw closed();
      if (input.moveOutDate < t.startDate) throw fieldRefused("moveOutDate", "before_start");
      const [renewal] = await tx
        .select({ id: tenancies.id })
        .from(tenancies)
        .where(and(eq(tenancies.renewedFromId, id), isNull(tenancies.deletedAt)));
      if (renewal && t.endDate && input.moveOutDate < t.endDate) throw renewedCantEndEarly();
      if (await anyPaid(tx, and(eq(rentPeriods.tenancyId, id), gt(rentPeriods.dueDate, input.moveOutDate)))) {
        throw paidAfterMoveOut();
      }

      await tx
        .update(tenancies)
        .set({ moveOutDate: input.moveOutDate, closedBy: actorId, updatedAt: now })
        .where(eq(tenancies.id, id));
      const cancelled = await tx
        .update(rentPeriods)
        .set({ cancelledAt: now })
        .where(
          and(
            eq(rentPeriods.tenancyId, id),
            gt(rentPeriods.dueDate, input.moveOutDate),
            isNull(rentPeriods.cancelledAt),
          ),
        )
        .returning({ id: rentPeriods.id });
      await audit(tx, {
        action: "tenancy.closed",
        userId: actorId,
        entityType: "tenancy",
        entityId: id,
        details: { moveOutDate: input.moveOutDate, periodsCancelled: cancelled.length },
        request,
      });
      if (input.moveOutDate <= today) await settleAfterMoveOut(tx, t.unitId, today, now);
    });
  } catch (err) {
    // A move-out after the end date stretches the tenancy into the next one's dates.
    if (isExclusionViolation(err)) throw overlap();
    throw err;
  }
  return getTenancy(deps, id);
}

/**
 * FR-TEN-008: a new tenancy for the same renter and unit, starting the day after this one's end date, linked as
 * "renewed from". Not for a closed tenancy (the renter has left), and only once.
 */
export async function renewTenancy(
  deps: TenancyDeps,
  actorId: string,
  id: string,
  input: TenancyRenew,
  request?: FastifyRequest,
) {
  const [t] = await deps.db
    .select()
    .from(tenancies)
    .where(and(eq(tenancies.id, id), isNull(tenancies.deletedAt)));
  if (!t?.endDate) throw notFound();
  if (t.moveOutDate) throw closed();
  const [renewal] = await deps.db
    .select({ id: tenancies.id })
    .from(tenancies)
    .where(and(eq(tenancies.renewedFromId, id), isNull(tenancies.deletedAt)));
  if (renewal) throw alreadyRenewed();
  return createTenancy(
    deps,
    actorId,
    {
      unitId: t.unitId,
      renterId: t.renterId,
      startDate: addDays(t.endDate, 1),
      durationMonths: input.durationMonths,
      monthlyRentSen: input.monthlyRentSen,
      paidUpTo: input.paidUpTo,
    },
    request,
    id,
  );
}

/**
 * FR-TEN-009: a new monthly rent from one month onwards. Every open month is recalculated from all the
 * amendments, so changes entered in any order give each month the right amount. Months already paid can't be
 * changed: the months paid before UnitKeeper, and months with payments recorded (US-20).
 */
export async function amendRent(
  deps: TenancyDeps,
  actorId: string,
  id: string,
  input: RentAmendmentInput,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  try {
    await deps.db.transaction(async (tx) => {
      const t = await lockedTenancy(tx, id);
      if (t.moveOutDate) throw closed();
      if (input.effectivePeriodNo > t.durationMonths) throw fieldRefused("effectivePeriodNo", "outside");
      const [paid] = await tx
        .select({ id: rentPeriods.id })
        .from(rentPeriods)
        .where(
          and(
            eq(rentPeriods.tenancyId, id),
            gte(rentPeriods.periodNo, input.effectivePeriodNo),
            eq(rentPeriods.isMigrated, true),
          ),
        )
        .limit(1);
      if (paid) throw monthsPaid();
      // US-20: so do months with payments recorded.
      if (
        await anyPaid(
          tx,
          and(eq(rentPeriods.tenancyId, id), gte(rentPeriods.periodNo, input.effectivePeriodNo)),
        )
      ) {
        throw monthsPaid();
      }

      await tx.insert(rentAmendments).values({
        id: newId(),
        tenancyId: id,
        effectivePeriodNo: input.effectivePeriodNo,
        monthlyRentSen: input.monthlyRentSen,
        reason: input.reason ?? null,
        createdBy: actorId,
        createdAt: now,
      });
      const amendments = await tx
        .select({
          effectivePeriodNo: rentAmendments.effectivePeriodNo,
          monthlyRentSen: rentAmendments.monthlyRentSen,
        })
        .from(rentAmendments)
        .where(eq(rentAmendments.tenancyId, id));
      const periods = await tx
        .select({ id: rentPeriods.id, periodNo: rentPeriods.periodNo, amountSen: rentPeriods.amountSen })
        .from(rentPeriods)
        .where(
          and(
            eq(rentPeriods.tenancyId, id),
            isNull(rentPeriods.cancelledAt),
            eq(rentPeriods.isMigrated, false),
          ),
        );
      for (const p of periods) {
        const amount = rentForPeriod(p.periodNo, t.initialRentSen, amendments);
        if (amount !== p.amountSen)
          await tx.update(rentPeriods).set({ amountSen: amount }).where(eq(rentPeriods.id, p.id));
      }
      await audit(tx, {
        action: "tenancy.rent_amended",
        userId: actorId,
        entityType: "tenancy",
        entityId: id,
        details: {
          effectivePeriodNo: input.effectivePeriodNo,
          monthlyRentSen: input.monthlyRentSen,
          reason: input.reason ?? null,
        },
        request,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err, "rent_amendments_tenancy_period")) throw amendmentExists();
    throw err;
  }
  return getTenancy(deps, id);
}

const depositColumns = {
  id: deposits.id,
  tenancyId: deposits.tenancyId,
  type: deposits.type,
  amountReceivedSen: deposits.amountReceivedSen,
  receivedOn: deposits.receivedOn,
  note: deposits.note,
  refundedAmountSen: deposits.refundedAmountSen,
  refundedOn: deposits.refundedOn,
  refundNote: deposits.refundNote,
  createdAt: deposits.createdAt,
  updatedAt: deposits.updatedAt,
};

/** FR-TEN-010: a tenancy's deposit entries, in the order they were added. Never a total (BR-09). */
const depositsOf = (db: Db, tenancyId: string) =>
  db
    .select(depositColumns)
    .from(deposits)
    .where(eq(deposits.tenancyId, tenancyId))
    .orderBy(asc(deposits.createdAt), asc(deposits.id));

/**
 * FR-TEN-010: a deposit is recorded once received or refunded, so neither date can be after today in Malaysia
 * (like a payment's date).
 */
function noFutureDates(input: DepositData, today: string) {
  if (input.receivedOn && input.receivedOn > today) throw fieldRefused("receivedOn", "future");
  if (input.refundedOn && input.refundedOn > today) throw fieldRefused("refundedOn", "future");
}

/** The columns an entry's input sets; left-out optional fields are cleared. */
const depositFields = (input: DepositData) => ({
  type: input.type,
  amountReceivedSen: input.amountReceivedSen,
  receivedOn: input.receivedOn ?? null,
  note: input.note ?? null,
  refundedAmountSen: input.refundedAmountSen ?? null,
  refundedOn: input.refundedOn ?? null,
  refundNote: input.refundNote ?? null,
});

/**
 * The audit log never holds the notes' text: an Admin may type renter details there, and the log outlives a
 * renter's purge (audit/write.ts). It records only whether a note is set.
 */
const NOTE_FIELDS = new Set(["note", "refundNote"]);
const noteless = <T extends Record<string, unknown>>(values: T) =>
  Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, NOTE_FIELDS.has(k) ? v !== null : v]),
  ) as Record<string, unknown>;

/**
 * FR-TEN-010: adds a deposit entry. Any tenancy, closed ones included: deposits are often noted or settled after
 * the move-out.
 */
export async function addDeposit(
  deps: TenancyDeps,
  actorId: string,
  tenancyId: string,
  input: DepositData,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  noFutureDates(input, businessDate(now));
  const id = newId();
  const fields = depositFields(input);
  await deps.db.transaction(async (tx) => {
    await lockedTenancy(tx, tenancyId);
    await tx
      .insert(deposits)
      .values({ id, tenancyId, ...fields, createdBy: actorId, createdAt: now, updatedAt: now });
    await audit(tx, {
      action: "deposit.created",
      userId: actorId,
      entityType: "deposit",
      entityId: id,
      details: { tenancyId, ...noteless(fields) },
      request,
    });
  });
  return getDeposit(deps, id);
}

/** FR-TEN-010: edits an entry, e.g. to record the refund at move-out. The audit entry names what changed. */
export async function updateDeposit(
  deps: TenancyDeps,
  actorId: string,
  id: string,
  input: DepositData,
  request?: FastifyRequest,
) {
  noFutureDates(input, businessDate(deps.clock.now()));
  const fields = depositFields(input);
  await deps.db.transaction(async (tx) => {
    const [before] = await tx
      .select(depositColumns)
      .from(deposits)
      .innerJoin(tenancies, eq(tenancies.id, deposits.tenancyId))
      .where(and(eq(deposits.id, id), isNull(tenancies.deletedAt)))
      .for("update", { of: deposits });
    if (!before) throw notFound();
    const changes = changedFields(before, fields);
    for (const k of NOTE_FIELDS) {
      const c = changes[k];
      if (c) changes[k] = { from: c.from !== null, to: c.to !== null };
    }
    if (Object.keys(changes).length === 0) return;
    await tx
      .update(deposits)
      .set({ ...fields, updatedAt: deps.clock.now() })
      .where(eq(deposits.id, id));
    await audit(tx, {
      action: "deposit.updated",
      userId: actorId,
      entityType: "deposit",
      entityId: id,
      details: { tenancyId: before.tenancyId, changes },
      request,
    });
  });
  return getDeposit(deps, id);
}

async function getDeposit(deps: TenancyDeps, id: string) {
  const [row] = await deps.db.select(depositColumns).from(deposits).where(eq(deposits.id, id));
  if (!row) throw notFound();
  return row;
}

/** CR-008: a renewed tenancy is deleted after its renewal, so the chain never points at a deleted one. */
const hasRenewal = () => new AppError(409, "TENANCY_HAS_RENEWAL", "errors.tenancies.hasRenewal");

/**
 * CR-008: hides a tenancy entered by mistake, with its rent months and deposits. If it was the tenancy lived in
 * today, the unit's status is worked out again. A tenancy that was renewed goes after its renewal (409). Deleting
 * a renewal frees its old tenancy to be renewed again. Payments block it (409 TENANCY_HAS_PAYMENTS): they are
 * never deleted (FR-RENT-006); void them first if they were entered by mistake too.
 */
export async function deleteTenancy(
  deps: TenancyDeps,
  actorId: string,
  id: string,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  const today = businessDate(now);
  await deps.db.transaction(async (tx) => {
    const t = await lockedTenancy(tx, id);
    const [renewal] = await tx
      .select({ id: tenancies.id })
      .from(tenancies)
      .where(and(eq(tenancies.renewedFromId, id), isNull(tenancies.deletedAt)))
      .limit(1);
    if (renewal) throw hasRenewal();
    if (await anyPaid(tx, eq(rentPeriods.tenancyId, id))) throw hasPayments();
    // renewed_from_id is unique among all rows, deleted ones too: cleared, so the old tenancy can be renewed again.
    await tx
      .update(tenancies)
      .set({ deletedAt: now, updatedAt: now, renewedFromId: null })
      .where(eq(tenancies.id, id));
    // Its open months closed too, so no rent list or reminder reading rent_periods on its own ever counts them.
    await tx
      .update(rentPeriods)
      .set({ cancelledAt: now })
      .where(and(eq(rentPeriods.tenancyId, id), isNull(rentPeriods.cancelledAt)));
    await audit(tx, {
      action: "tenancy.deleted",
      userId: actorId,
      entityType: "tenancy",
      entityId: id,
      // The renter by id only, as for every tenancy entry.
      details: {
        unitId: t.unitId,
        renterId: t.renterId,
        startDate: t.startDate,
        durationMonths: t.durationMonths,
        renewedFromId: t.renewedFromId,
      },
      request,
    });
    await settleAfterDeletedTenancy(tx, t, today, now);
  });
}
