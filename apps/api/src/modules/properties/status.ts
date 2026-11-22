import type { FastifyRequest } from "fastify";
import { type ImpliedStatus, type UnitStatusChange, manualStatusOptions } from "@unitkeeper/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import { unitStatusHistory, units, users } from "../../db/schema/index.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";
import type { PropertyDeps } from "./service.ts";

/**
 * What the unit's tenancies say its status is (FR-PROP-004). There are no tenancies yet: US-12 makes this look
 * at them (Occupied while one is active).
 */
export const impliedStatus = (): ImpliedStatus => "vacant";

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
    if (!manualStatusOptions(unit.status, impliedStatus()).includes(input.status)) {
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
