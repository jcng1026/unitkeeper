import type { FastifyRequest } from "fastify";
import type { PropertyInput, UnitCreate, UnitStatus, UnitUpdate } from "@unitkeeper/shared";
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { changedFields, isUniqueViolation } from "../../audit/diff.ts";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { properties, units } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";

export interface PropertyDeps {
  db: Db;
  clock: Clock;
}

const propertyExists = () => new AppError(409, "PROPERTY_EXISTS", "errors.properties.exists");
const unitNumberTaken = () => new AppError(409, "UNIT_NUMBER_TAKEN", "errors.units.numberTaken");

/** Every property with how many units it has, by name. Deleted ones (Sprint 6) never show. */
export async function listProperties(deps: PropertyDeps) {
  return deps.db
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
    .leftJoin(units, and(eq(units.propertyId, properties.id), isNull(units.deletedAt)))
    .where(isNull(properties.deletedAt))
    .groupBy(properties.id)
    .orderBy(asc(properties.name));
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
export async function listUnits(
  deps: PropertyDeps,
  filters: { propertyId?: string; status?: UnitStatus } = {},
) {
  const conditions = [isNull(units.deletedAt), isNull(properties.deletedAt)];
  if (filters.propertyId) conditions.push(eq(units.propertyId, filters.propertyId));
  if (filters.status) conditions.push(eq(units.status, filters.status));
  const rows = await deps.db
    .select(unitColumns)
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(...conditions));
  return rows.sort(
    (a, b) =>
      naturally.compare(a.propertyName, b.propertyName) || naturally.compare(a.unitNumber, b.unitNumber),
  );
}

export async function getUnit(deps: PropertyDeps, id: string) {
  const [row] = await deps.db
    .select(unitColumns)
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(eq(units.id, id), isNull(units.deletedAt), isNull(properties.deletedAt)));
  if (!row) throw notFound();
  return row;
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
  return getUnit(deps, id);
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
  if (Object.keys(changes).length === 0) return getUnit(deps, id);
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
  return getUnit(deps, id);
}
