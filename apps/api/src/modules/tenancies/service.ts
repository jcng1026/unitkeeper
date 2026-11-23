import type { FastifyRequest } from "fastify";
import {
  type TenancyInput,
  businessDate,
  isMigrated,
  maskIdNumber,
  paidUpToProblem,
  rentPeriods as periodDates,
  tenancyStatus,
} from "@unitkeeper/shared";
import { type SQL, and, asc, desc, eq, isNull } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { properties, rentPeriods, renters, tenancies, units } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";
import { occupyIfStarted } from "./occupy.ts";

// US-12 Create a tenancy (FR-TEN-001 to -004, FR-RENT-001/002, FR-PROP-004). Admin-only (CR-006): the routes
// check the permission matrix before anything here runs.

export interface TenancyDeps {
  db: Db;
  clock: Clock;
}

const unitUnavailable = () => new AppError(409, "UNIT_UNAVAILABLE", "errors.tenancies.unitUnavailable");
const overlap = () => new AppError(409, "TENANCY_OVERLAP", "errors.tenancies.overlap");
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
      createdAt: tenancies.createdAt,
    })
    .from(tenancies)
    .where(eq(tenancies.id, id));
  const periods = await deps.db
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
  return { ...summary, ...extra, periods };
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
      const [renter] = await tx
        .select({ id: renters.id })
        .from(renters)
        .where(and(eq(renters.id, input.renterId), isNull(renters.deletedAt), isNull(renters.purgedAt)));
      if (!renter) throw notFound();

      await tx.insert(tenancies).values({
        id,
        unitId: input.unitId,
        renterId: input.renterId,
        startDate: input.startDate,
        durationMonths: input.durationMonths,
        initialRentSen: input.monthlyRentSen,
        occupantsNote: input.occupantsNote ?? null,
        notes: input.notes ?? null,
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
        },
        request,
      });
      if (input.startDate <= today) await occupyIfStarted(tx, input.unitId, today, now);
    });
  } catch (err) {
    if (isExclusionViolation(err)) throw overlap();
    throw err;
  }
  return getTenancy(deps, id);
}
