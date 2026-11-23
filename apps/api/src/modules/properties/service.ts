import type { FastifyRequest } from "fastify";
import {
  AVAILABLE_STATUSES,
  type PropertyInput,
  type Role,
  type UnitCreate,
  type UnitStatus,
  type UnitUpdate,
  businessDate,
  manualStatusOptions,
} from "@unitkeeper/shared";
import { and, asc, count, eq, gte, ilike, inArray, isNull, lte, or } from "drizzle-orm";
import { changedFields, isUniqueViolation } from "../../audit/diff.ts";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { properties, unitStatusHistory, units } from "../../db/schema/index.ts";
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
  // An Agent sees a property only through its available units (an Admin sees every property, even empty ones).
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

/** FR-PROP-009 (CR-006): every filter is optional; a unit without a value never matches that value's filter. */
export interface UnitFilters {
  propertyId?: string;
  status?: UnitStatus;
  /** At least this many bedrooms. */
  minBedrooms?: number;
  /** At least this many bathrooms. */
  minBathrooms?: number;
  /** Asking rent from / up to, in sen. */
  minRentSen?: number;
  maxRentSen?: number;
}

/** Who is asking: the scope of every units query depends on it. */
export interface Viewer {
  id: string;
  role: Role;
}

/**
 * FR-ACL-002, the one place it is decided: an Admin sees every unit; an Agent only available ones (Vacant or
 * Notice Given, CR-006). Every query that reads units adds this condition, so "forgot to check" returns nothing
 * rather than leaking (security design §4.3). `undefined` means "no restriction".
 */
export const unitScope = (viewer: Viewer) =>
  viewer.role === "admin" ? undefined : inArray(units.status, [...AVAILABLE_STATUSES]);

/**
 * What a unit row may show this viewer. Agents get details, asking rent and status, but not the Admin's notes:
 * free text can hold anything, including a renter's details (CR-006, FR-ACL-002). Left out, not blanked, so it
 * can't leak through a field the screen ignores.
 */
const shownTo =
  (viewer: Viewer) =>
  <T extends { notes: string | null }>(row: T): T | Omit<T, "notes"> => {
    if (viewer.role === "admin") return row;
    const rest: Partial<T> = { ...row };
    delete rest.notes;
    return rest as Omit<T, "notes">;
  };

/** For re-reading a unit right after creating or saving it: the caller's access was already checked. */
const alreadyChecked: Viewer = { id: "", role: "admin" };

/** Property name, then unit number, the way people read them. */
const byPropertyThenNumber = (a: { propertyName: string; unitNumber: string }, b: typeof a) =>
  naturally.compare(a.propertyName, b.propertyName) || naturally.compare(a.unitNumber, b.unitNumber);

/**
 * FR-PROP-009: units, filtered, by property name and then unit number in natural order. Sorted here, not in SQL:
 * a portfolio is hundreds of units, not millions.
 */
export async function listUnits(deps: PropertyDeps, viewer: Viewer, filters: UnitFilters = {}) {
  const conditions = [isNull(units.deletedAt), isNull(properties.deletedAt), unitScope(viewer)];
  if (filters.propertyId) conditions.push(eq(units.propertyId, filters.propertyId));
  if (filters.status) conditions.push(eq(units.status, filters.status));
  // gte/lte are false for NULL, so a unit with no bedrooms or rent recorded never matches these filters.
  if (filters.minBedrooms !== undefined) conditions.push(gte(units.bedrooms, filters.minBedrooms));
  if (filters.minBathrooms !== undefined) conditions.push(gte(units.bathrooms, filters.minBathrooms));
  if (filters.minRentSen !== undefined) conditions.push(gte(units.askingRentSen, filters.minRentSen));
  if (filters.maxRentSen !== undefined) conditions.push(lte(units.askingRentSen, filters.maxRentSen));
  const rows = await deps.db
    .select(unitColumns)
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(...conditions));
  return rows.sort(byPropertyThenNumber).map(shownTo(viewer));
}

export async function getUnit(deps: PropertyDeps, viewer: Viewer, id: string) {
  const [row] = await deps.db
    .select(unitColumns)
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(eq(units.id, id), isNull(units.deletedAt), isNull(properties.deletedAt), unitScope(viewer)));
  if (!row) throw notFound();
  return {
    ...shownTo(viewer)(row),
    // FR-PROP-005: the statuses that may be set by hand from here, so the page offers only those. Only Admins
    // change status (CR-006).
    statusOptions:
      viewer.role === "admin"
        ? manualStatusOptions(row.status, await impliedStatus(deps.db, id, businessDate(deps.clock.now())))
        : [],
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
  return rows.sort(byPropertyThenNumber).map(shownTo(viewer));
}
