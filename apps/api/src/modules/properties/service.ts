import type { FastifyRequest } from "fastify";
import {
  type PropertyInput,
  type Role,
  type UnitCreate,
  type UnitStatus,
  type UnitUpdate,
  manualStatusOptions,
} from "@unitkeeper/shared";
import { and, asc, count, eq, exists, ilike, inArray, isNull, not, or, sql } from "drizzle-orm";
import { changedFields, isUniqueViolation } from "../../audit/diff.ts";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { properties, unitAssignments, unitStatusHistory, units, users } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";
import { impliedStatus } from "./status.ts";

export interface PropertyDeps {
  db: Db;
  clock: Clock;
}

const propertyExists = () => new AppError(409, "PROPERTY_EXISTS", "errors.properties.exists");
const unitNumberTaken = () => new AppError(409, "UNIT_NUMBER_TAKEN", "errors.units.numberTaken");

/** Every property with how many units it has, by name. Deleted ones (Sprint 6) never show. */
export async function listProperties(deps: PropertyDeps, viewer: Viewer) {
  const scope = unitScope(viewer);
  const rows = await deps.db
    .select({
      id: properties.id,
      name: properties.name,
      address: properties.address,
      postcode: properties.postcode,
      city: properties.city,
      state: properties.state,
      unitCount: count(units.id),
    })
    .from(properties)
    .leftJoin(units, and(eq(units.propertyId, properties.id), isNull(units.deletedAt), scope))
    .where(isNull(properties.deletedAt))
    .groupBy(properties.id)
    .orderBy(asc(properties.name));
  // An Agent sees a property only through their units in it (an Admin sees every property, even empty ones).
  return viewer.role === "admin" ? rows : rows.filter((r) => r.unitCount > 0);
}

async function findProperty(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(properties)
    .where(and(eq(properties.id, id), isNull(properties.deletedAt)));
  if (!row) throw notFound();
  return row;
}

/** FR-PROP-001. The name is unique (ignoring case): two "Residensi Aman"s couldn't be told apart. */
export async function createProperty(
  deps: PropertyDeps,
  actorId: string,
  input: PropertyInput,
  request?: FastifyRequest,
) {
  const id = newId();
  try {
    return await deps.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(properties)
        .values({ id, ...input })
        .returning();
      await audit(tx, {
        action: "property.created",
        userId: actorId,
        entityType: "property",
        entityId: id,
        details: { name: input.name },
        request,
      });
      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err, "properties_name_unique")) throw propertyExists();
    throw err;
  }
}

export async function updateProperty(
  deps: PropertyDeps,
  actorId: string,
  id: string,
  input: PropertyInput,
  request?: FastifyRequest,
) {
  const before = await findProperty(deps.db, id);
  const changes = changedFields(before, input);
  if (Object.keys(changes).length === 0) return before;
  try {
    return await deps.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(properties)
        .set({ ...input, updatedAt: deps.clock.now() })
        .where(eq(properties.id, id))
        .returning();
      await audit(tx, {
        action: "property.updated",
        userId: actorId,
        entityType: "property",
        entityId: id,
        details: { changes },
        request,
      });
      return updated;
    });
  } catch (err) {
    if (isUniqueViolation(err, "properties_name_unique")) throw propertyExists();
    throw err;
  }
}

/** The columns a unit list or page shows, with its property's name. */
const unitColumns = {
  id: units.id,
  propertyId: units.propertyId,
  propertyName: properties.name,
  unitNumber: units.unitNumber,
  floor: units.floor,
  type: units.type,
  bedrooms: units.bedrooms,
  bathrooms: units.bathrooms,
  builtUpSqft: units.builtUpSqft,
  furnishing: units.furnishing,
  askingRentSen: units.askingRentSen,
  notes: units.notes,
  status: units.status,
  statusChangedAt: units.statusChangedAt,
};

/** Compares the way people read unit numbers: numbers as numbers ("B-2-1" before "B-12-1"), case ignored. */
const naturally = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * FR-PROP-009 (first part): units, optionally of one property and/or in one status, by property name and then
 * unit number in natural order. Sorted here, not in SQL: a portfolio is hundreds of units, not millions.
 */
export interface UnitFilters {
  propertyId?: string;
  status?: UnitStatus;
  /** FR-PROP-009: units this Agent is assigned to. */
  agentId?: string;
  /** FR-PROP-007: units nobody is assigned to. */
  needsAssignment?: boolean;
}

/** "Is anyone (or this Agent) assigned to the unit?" as SQL, for the filters. */
const assigned = (agentId?: string) =>
  // The brackets are needed: Drizzle's exists() doesn't add them around raw SQL ("exists select 1" is invalid).
  exists(
    sql`(select 1 from ${unitAssignments} where ${unitAssignments.unitId} = ${units.id}${
      agentId ? sql` and ${unitAssignments.userId} = ${agentId}` : sql``
    })`,
  );

/** Who is asking: the scope of every units query depends on it. */
export interface Viewer {
  id: string;
  role: Role;
}

/**
 * FR-ACL-002, the one place it is decided: an Admin sees every unit; an Agent only the units assigned to them.
 * Every query that reads units adds this condition, so "forgot to check" returns nothing rather than leaking
 * (security design §4.3). `undefined` means "no restriction".
 */
export const unitScope = (viewer: Viewer) => (viewer.role === "admin" ? undefined : assigned(viewer.id));

/** For re-reading a unit right after creating or saving it: the caller's access was already checked. */
const alreadyChecked: Viewer = { id: "", role: "admin" };

/** Each unit's assigned Agents (id and name), fetched in one query for the whole list. */
async function agentsFor(db: Db, unitIds: string[]) {
  const byUnit = new Map<string, { id: string; displayName: string }[]>();
  if (unitIds.length === 0) return byUnit;
  const rows = await db
    .select({ unitId: unitAssignments.unitId, id: users.id, displayName: users.displayName })
    .from(unitAssignments)
    .innerJoin(users, eq(users.id, unitAssignments.userId))
    .where(inArray(unitAssignments.unitId, unitIds));
  for (const r of rows.sort((a, b) => naturally.compare(a.displayName, b.displayName))) {
    byUnit.set(r.unitId, [...(byUnit.get(r.unitId) ?? []), { id: r.id, displayName: r.displayName }]);
  }
  return byUnit;
}

export async function listUnits(deps: PropertyDeps, viewer: Viewer, filters: UnitFilters = {}) {
  const conditions = [isNull(units.deletedAt), isNull(properties.deletedAt), unitScope(viewer)];
  if (filters.propertyId) conditions.push(eq(units.propertyId, filters.propertyId));
  if (filters.status) conditions.push(eq(units.status, filters.status));
  if (filters.agentId) conditions.push(assigned(filters.agentId));
  if (filters.needsAssignment) conditions.push(not(assigned()));
  const rows = await deps.db
    .select(unitColumns)
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(...conditions));
  const agents = await agentsFor(
    deps.db,
    rows.map((r) => r.id),
  );
  return rows
    .map((r) => ({ ...r, agents: agents.get(r.id) ?? [] }))
    .sort(
      (a, b) =>
        naturally.compare(a.propertyName, b.propertyName) || naturally.compare(a.unitNumber, b.unitNumber),
    );
}

export async function getUnit(deps: PropertyDeps, viewer: Viewer, id: string) {
  const [row] = await deps.db
    .select(unitColumns)
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(eq(units.id, id), isNull(units.deletedAt), isNull(properties.deletedAt), unitScope(viewer)));
  if (!row) throw notFound();
  const agents = await agentsFor(deps.db, [id]);
  // FR-PROP-005: the statuses that may be set by hand from here, so the page offers only those.
  return {
    ...row,
    agents: agents.get(id) ?? [],
    statusOptions: manualStatusOptions(row.status, impliedStatus()),
  };
}

/** FR-PROP-002/003: a new unit always starts as Vacant (the database default). */
export async function createUnit(
  deps: PropertyDeps,
  actorId: string,
  input: UnitCreate,
  request?: FastifyRequest,
) {
  await findProperty(deps.db, input.propertyId);
  const id = newId();
  try {
    await deps.db.transaction(async (tx) => {
      await tx.insert(units).values({ id, ...input });
      // The history starts with the unit: "Vacant, created by …".
      await tx.insert(unitStatusHistory).values({
        id: newId(),
        unitId: id,
        toStatus: "vacant",
        changedBy: actorId,
        changedAt: deps.clock.now(),
      });
      await audit(tx, {
        action: "unit.created",
        userId: actorId,
        entityType: "unit",
        entityId: id,
        details: { propertyId: input.propertyId, unitNumber: input.unitNumber },
        request,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err, "units_number_per_property")) throw unitNumberTaken();
    throw err;
  }
  return getUnit(deps, alreadyChecked, id);
}

export async function updateUnit(
  deps: PropertyDeps,
  actorId: string,
  id: string,
  input: UnitUpdate,
  request?: FastifyRequest,
) {
  const [before] = await deps.db
    .select()
    .from(units)
    .where(and(eq(units.id, id), isNull(units.deletedAt)));
  if (!before) throw notFound();
  const changes = changedFields(before, input);
  if (Object.keys(changes).length === 0) return getUnit(deps, alreadyChecked, id);
  try {
    await deps.db.transaction(async (tx) => {
      await tx
        .update(units)
        .set({ ...input, updatedAt: deps.clock.now() })
        .where(eq(units.id, id));
      await audit(tx, {
        action: "unit.updated",
        userId: actorId,
        entityType: "unit",
        entityId: id,
        details: { changes },
        request,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err, "units_number_per_property")) throw unitNumberTaken();
    throw err;
  }
  return getUnit(deps, alreadyChecked, id);
}

/** LIKE treats % and _ as wildcards: a search for "50%" must look for those characters, not "anything". */
const likeText = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * FR-SRCH-001/002 (units part; renters and prospects join with their stories): unit number or property name,
 * ignoring case for Latin letters, Chinese characters as typed, within the viewer's scope. At most 20 results.
 */
export async function searchUnits(deps: PropertyDeps, viewer: Viewer, query: string) {
  const pattern = likeText(query.trim());
  const rows = await deps.db
    .select(unitColumns)
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(
      and(
        isNull(units.deletedAt),
        isNull(properties.deletedAt),
        unitScope(viewer),
        or(ilike(units.unitNumber, pattern), ilike(properties.name, pattern)),
      ),
    )
    .limit(20);
  return rows.sort(
    (a, b) =>
      naturally.compare(a.propertyName, b.propertyName) || naturally.compare(a.unitNumber, b.unitNumber),
  );
}
