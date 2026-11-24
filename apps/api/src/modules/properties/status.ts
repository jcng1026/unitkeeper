import type { FastifyRequest } from "fastify";
import {
  type ImpliedStatus,
  type IsoDate,
  type UnitStatusChange,
  businessDate,
  manualStatusOptions,
} from "@unitkeeper/shared";
import { and, desc, eq, gt, isNull, lte, or } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { tenancies, unitStatusHistory, units, users } from "../../db/schema/index.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";
import type { PropertyDeps } from "./service.ts";

/**
 * A tenancy someone lives under on `today` (FR-PROP-004): started, and not moved out. Its end date doesn't matter:
 * a tenancy past its end without a move-out is Expired, but the renter is still there until the move-out is
 * recorded (US-14). The one definition, used by the unit page and the nightly job alike.
 */
export const livedIn = (today: IsoDate) =>
  and(
    isNull(tenancies.deletedAt),
    lte(tenancies.startDate, today),
    // The move-out date is the day the renter leaves: from then on they no longer live here (US-14).
    or(isNull(tenancies.moveOutDate), gt(tenancies.moveOutDate, today)),
  );

/** What the unit's tenancies say its status is (FR-PROP-004): Occupied while one is lived in, else Vacant. */
export async function impliedStatus(
  db: Pick<Db, "select">,
  unitId: string,
  today: IsoDate,
): Promise<ImpliedStatus> {
  const [row] = await db
    .select({ id: tenancies.id })
    .from(tenancies)
    .where(and(eq(tenancies.unitId, unitId), livedIn(today)))
    .limit(1);
  return row ? "occupied" : "vacant";
}

const statusNotAllowed = (from: string, to: string) =>
  new AppError(409, "STATUS_NOT_ALLOWED", "errors.units.statusNotAllowed", { from, to });

/**
 * FR-PROP-005: a person sets Reserved, Notice Given or Unavailable, or returns the unit from one of those. The
 * row is locked while checking, so two people changing it at once can't both succeed from the same status.
 * The caller has already checked the viewer may reach this unit.
 */
export async function changeUnitStatus(
  deps: PropertyDeps,
  actorId: string,
  id: string,
  input: UnitStatusChange,
  request?: FastifyRequest,
) {
  await deps.db.transaction(async (tx) => {
    const [unit] = await tx
      .select({ status: units.status })
      .from(units)
      .where(and(eq(units.id, id), isNull(units.deletedAt)))
      .for("update");
    if (!unit) throw notFound();
    const implied = await impliedStatus(tx, id, businessDate(deps.clock.now()));
    if (!manualStatusOptions(unit.status, implied).includes(input.status)) {
      throw statusNotAllowed(unit.status, input.status);
    }
    const now = deps.clock.now();
    await tx
      .update(units)
      .set({ status: input.status, statusChangedAt: now, updatedAt: now })
      .where(eq(units.id, id));
    await tx.insert(unitStatusHistory).values({
      id: newId(),
      unitId: id,
      fromStatus: unit.status,
      toStatus: input.status,
      changedBy: actorId,
      reason: input.reason ?? null,
      changedAt: now,
    });
    await audit(tx, {
      action: "unit.status_changed",
      userId: actorId,
      entityType: "unit",
      entityId: id,
      details: { changes: { status: { from: unit.status, to: input.status } }, reason: input.reason ?? null },
      request,
    });
  });
}

/** FR-PROP-005: newest first, with the name of whoever changed it (none for automatic changes). */
export async function statusHistory(deps: PropertyDeps, id: string) {
  return deps.db
    .select({
      id: unitStatusHistory.id,
      fromStatus: unitStatusHistory.fromStatus,
      toStatus: unitStatusHistory.toStatus,
      reason: unitStatusHistory.reason,
      changedAt: unitStatusHistory.changedAt,
      changedBy: users.displayName,
    })
    .from(unitStatusHistory)
    .leftJoin(users, eq(users.id, unitStatusHistory.changedBy))
    .where(eq(unitStatusHistory.unitId, id))
    .orderBy(desc(unitStatusHistory.changedAt), desc(unitStatusHistory.id));
}
