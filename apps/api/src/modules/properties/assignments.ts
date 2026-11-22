import type { FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import { properties, unitAssignments, units, users } from "../../db/schema/index.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import type { PropertyDeps } from "./service.ts";

/**
 * Only Agents are assigned: Admins see every unit anyway. Someone still invited may be assigned already, so their
 * units are ready when they finish setting up; someone deactivated may not.
 */
async function findAssignableAgent(deps: PropertyDeps, userId: string) {
  const [agent] = await deps.db
    .select({ id: users.id, role: users.role, status: users.status })
    .from(users)
    .where(eq(users.id, userId));
  if (!agent) throw notFound();
  if (agent.role !== "agent" || agent.status === "deactivated") {
    throw new AppError(409, "NOT_AN_AGENT", "errors.assign.notAgent");
  }
  return agent;
}

async function findUnit(deps: PropertyDeps, unitId: string) {
  const [unit] = await deps.db
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.id, unitId), isNull(units.deletedAt)));
  if (!unit) throw notFound();
  return unit;
}

/** FR-PROP-006: assign one Agent to one unit. Assigning twice changes nothing (and isn't audited twice). */
export async function assignAgent(
  deps: PropertyDeps,
  actorId: string,
  unitId: string,
  agentId: string,
  request?: FastifyRequest,
) {
  await findUnit(deps, unitId);
  await findAssignableAgent(deps, agentId);
  await deps.db.transaction(async (tx) => {
    const added = await tx
      .insert(unitAssignments)
      .values({ unitId, userId: agentId, assignedBy: actorId, assignedAt: deps.clock.now() })
      .onConflictDoNothing()
      .returning({ unitId: unitAssignments.unitId });
    if (added.length > 0) {
      await audit(tx, {
        action: "unit.assigned",
        userId: actorId,
        entityType: "unit",
        entityId: unitId,
        details: { agentId },
        request,
      });
    }
  });
}

/**
 * Remove an Agent from a unit. It takes effect on their very next request (FR-ACL-005): access is checked against
 * this table every time, never remembered.
 */
export async function unassignAgent(
  deps: PropertyDeps,
  actorId: string,
  unitId: string,
  agentId: string,
  request?: FastifyRequest,
) {
  await findUnit(deps, unitId);
  await deps.db.transaction(async (tx) => {
    const removed = await tx
      .delete(unitAssignments)
      .where(and(eq(unitAssignments.unitId, unitId), eq(unitAssignments.userId, agentId)))
      .returning({ unitId: unitAssignments.unitId });
    if (removed.length > 0) {
      await audit(tx, {
        action: "unit.unassigned",
        userId: actorId,
        entityType: "unit",
        entityId: unitId,
        details: { agentId },
        request,
      });
    }
  });
}

/**
 * FR-PROP-006: assign an Agent to every unit the property has **now**. Units added later are not included: each
 * new unit is a deliberate choice (it may belong to a different Agent).
 */
export async function assignAllUnits(
  deps: PropertyDeps,
  actorId: string,
  propertyId: string,
  agentId: string,
  request?: FastifyRequest,
) {
  const [property] = await deps.db
    .select({ id: properties.id })
    .from(properties)
    .where(and(eq(properties.id, propertyId), isNull(properties.deletedAt)));
  if (!property) throw notFound();
  await findAssignableAgent(deps, agentId);

  return deps.db.transaction(async (tx) => {
    const current = await tx
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.propertyId, propertyId), isNull(units.deletedAt)));
    if (current.length === 0) return { unitsAssigned: 0 };
    const added = await tx
      .insert(unitAssignments)
      .values(
        current.map((u) => ({
          unitId: u.id,
          userId: agentId,
          assignedBy: actorId,
          assignedAt: deps.clock.now(),
        })),
      )
      .onConflictDoNothing()
      .returning({ unitId: unitAssignments.unitId });
    await audit(tx, {
      action: "property.assigned_all",
      userId: actorId,
      entityType: "property",
      entityId: propertyId,
      details: { agentId, unitsAssigned: added.length, unitsInProperty: current.length },
      request,
    });
    return { unitsAssigned: added.length };
  });
}

/**
 * FR-AUTH-011 (first part): when an Agent is deactivated, all their assignments go, so their units show up under
 * "Needs assignment". Runs inside the deactivation's own transaction. Returns how many were removed.
 * (Flagging their future viewings comes with viewings, Sprint 5.)
 */
export async function removeAllAssignments(
  tx: Pick<PropertyDeps["db"], "delete">,
  agentId: string,
): Promise<number> {
  const removed = await tx
    .delete(unitAssignments)
    .where(eq(unitAssignments.userId, agentId))
    .returning({ unitId: unitAssignments.unitId });
  return removed.length;
}
