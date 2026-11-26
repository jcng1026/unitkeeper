import type { FastifyRequest } from "fastify";
import {
  AVAILABLE_STATUSES,
  type PropertyInput,
  type Role,
  type UnitCreate,
  type UnitStatus,
  type RentMonthState,
  type UnitUpdate,
  businessDate,
  manualStatusOptions,
} from "@unitkeeper/shared";
import { and, asc, count, eq, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { changedFields, isUniqueViolation } from "../../audit/diff.ts";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import {
  properties,
  rentPeriods,
  renters,
  tenancies,
  unitStatusHistory,
  units,
  viewings,
} from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";
import { paidByPeriod, withState } from "../payments/service.ts";
import { impliedStatus, livedIn } from "./status.ts";

export interface PropertyDeps {
  db: Db;
  clock: Clock;
}

const propertyExists = () => new AppError(409, "PROPERTY_EXISTS", "errors.properties.exists");
const unitNumberTaken = () => new AppError(409, "UNIT_NUMBER_TAKEN", "errors.units.numberTaken");
/** CR-008: a property is deleted only once it has no units, a unit only once it has no tenancies. */
const propertyHasUnits = () => new AppError(409, "PROPERTY_HAS_UNITS", "errors.properties.hasUnits");
const unitHasTenancies = () => new AppError(409, "UNIT_HAS_TENANCIES", "errors.units.hasTenancies");
const unitHasViewings = () => new AppError(409, "UNIT_HAS_VIEWINGS", "errors.units.hasViewings");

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
 * FR-VIEW-017, FR-ACL-002: for opening one unit (its page and photos), an Agent also reaches, read-only, the unit
 * of one of their own viewings to come, even once it stopped being available, until that viewing ends. Lists and
 * search keep to `unitScope`.
 */
export const unitScopeWithViewings = (viewer: Viewer) =>
  viewer.role === "admin"
    ? undefined
    : or(
        inArray(units.status, [...AVAILABLE_STATUSES]),
        inArray(
          units.id,
          sql`(SELECT ${viewings.unitId} FROM ${viewings}
               WHERE (${viewings.assignedUserId} = ${viewer.id} OR ${viewings.attendingUserId} = ${viewer.id})
                 AND ${viewings.status} IN ('requested', 'scheduled')
                 AND ${viewings.startsAt} + make_interval(mins => ${viewings.durationMin}::int) > now())`,
        ),
      );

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
  const shown = rows.sort(byPropertyThenNumber).map(shownTo(viewer));
  // Renters and rent are Admin-only (CR-006): an Agent's rows don't have these fields at all.
  if (viewer.role !== "admin" || shown.length === 0) return shown;
  const now = await livingNow(
    deps,
    rows.map((r) => r.id),
  );
  return shown.map((u) => ({ ...u, ...(now.get(u.id) ?? { occupant: null, nextDue: null }) }));
}

/** What the Units list shows of a month still owed (US-21). */
const nextDueOf = (m: { dueDate: string; amountSen: number } & RentMonthState) => ({
  dueDate: m.dueDate,
  amountSen: m.amountSen,
  paidSen: m.paidSen,
  status: m.status,
  daysOverdue: m.daysOverdue,
});

/**
 * CR-009, the Units list for Admins: who lives in each unit today and the earliest rent month still owed, with
 * its status (US-21): an overdue month shows before the next one due.
 */
async function livingNow(deps: PropertyDeps, unitIds: string[]) {
  const today = businessDate(deps.clock.now());
  const living = await deps.db
    .select({
      unitId: tenancies.unitId,
      tenancyId: tenancies.id,
      renterName: renters.fullName,
      moveOutDate: tenancies.moveOutDate,
    })
    .from(tenancies)
    .innerJoin(renters, eq(renters.id, tenancies.renterId))
    .where(and(inArray(tenancies.unitId, unitIds), livedIn(today)));
  // US-21: the earliest month still owed, overdue ones included (not paid, cancelled or paid before UnitKeeper).
  const months =
    living.length === 0
      ? []
      : await deps.db
          .select({
            id: rentPeriods.id,
            tenancyId: rentPeriods.tenancyId,
            dueDate: rentPeriods.dueDate,
            amountSen: rentPeriods.amountSen,
            isMigrated: rentPeriods.isMigrated,
            cancelledAt: rentPeriods.cancelledAt,
          })
          .from(rentPeriods)
          .where(
            and(
              inArray(
                rentPeriods.tenancyId,
                living.map((l) => l.tenancyId),
              ),
              isNull(rentPeriods.cancelledAt),
              eq(rentPeriods.isMigrated, false),
            ),
          )
          .orderBy(asc(rentPeriods.dueDate));
  const paid = await paidByPeriod(
    deps.db,
    months.map((m) => m.id),
  );
  const firstDue = new Map<string, ReturnType<typeof nextDueOf>>();
  for (const m of months) {
    if (firstDue.has(m.tenancyId)) continue;
    const view = withState(m, paid.get(m.id) ?? 0, today);
    if (view.status !== "paid") firstDue.set(m.tenancyId, nextDueOf(view));
  }
  return new Map(
    living.map((l) => [
      l.unitId,
      {
        occupant: { tenancyId: l.tenancyId, renterName: l.renterName, moveOutDate: l.moveOutDate },
        nextDue: firstDue.get(l.tenancyId) ?? null,
      },
    ]),
  );
}

export async function getUnit(deps: PropertyDeps, viewer: Viewer, id: string) {
  const [row] = await deps.db
    .select(unitColumns)
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(
      and(
        eq(units.id, id),
        isNull(units.deletedAt),
        isNull(properties.deletedAt),
        unitScopeWithViewings(viewer),
      ),
    );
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
  const id = newId();
  try {
    await deps.db.transaction(async (tx) => {
      // Share-locked, so the property can't be deleted between this check and the insert (CR-008).
      const [property] = await tx
        .select({ id: properties.id })
        .from(properties)
        .where(and(eq(properties.id, input.propertyId), isNull(properties.deletedAt)))
        .for("share");
      if (!property) throw notFound();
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

/**
 * CR-008 (SRS §3.2 "Soft-delete any record"): hides a property that has no units left; it is kept in the database
 * and the audit log says who deleted it. A property with units says so (409): delete the units first.
 */
export async function deleteProperty(
  deps: PropertyDeps,
  actorId: string,
  id: string,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    // Locked: a new unit share-locks the same row, so one can't be added while this property is being deleted.
    const [property] = await tx
      .select({ name: properties.name })
      .from(properties)
      .where(and(eq(properties.id, id), isNull(properties.deletedAt)))
      .for("update");
    if (!property) throw notFound();
    const [unit] = await tx
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.propertyId, id), isNull(units.deletedAt)))
      .limit(1);
    if (unit) throw propertyHasUnits();
    await tx.update(properties).set({ deletedAt: now, updatedAt: now }).where(eq(properties.id, id));
    await audit(tx, {
      action: "property.deleted",
      userId: actorId,
      entityType: "property",
      entityId: id,
      details: { name: property.name },
      request,
    });
  });
}

/**
 * CR-008: hides a unit that has no tenancies (a unit entered by mistake). Its status history stays. A unit with
 * tenancies says so (409): they are the unit's history, so they go first, one by one.
 */
export async function deleteUnit(deps: PropertyDeps, actorId: string, id: string, request?: FastifyRequest) {
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    // Locked: a new tenancy locks the same row, so one can't be added while this unit is being deleted.
    const [unit] = await tx
      .select({ propertyId: units.propertyId, unitNumber: units.unitNumber })
      .from(units)
      .where(and(eq(units.id, id), isNull(units.deletedAt)))
      .for("update");
    if (!unit) throw notFound();
    const [tenancy] = await tx
      .select({ id: tenancies.id })
      .from(tenancies)
      .where(and(eq(tenancies.unitId, id), isNull(tenancies.deletedAt)))
      .limit(1);
    if (tenancy) throw unitHasTenancies();
    // US-27: not while it has viewings to come; they would point at a unit nobody can open.
    const [viewing] = await tx
      .select({ id: viewings.id })
      .from(viewings)
      .where(and(eq(viewings.unitId, id), inArray(viewings.status, ["requested", "scheduled"])))
      .limit(1);
    if (viewing) throw unitHasViewings();
    await tx.update(units).set({ deletedAt: now, updatedAt: now }).where(eq(units.id, id));
    await audit(tx, {
      action: "unit.deleted",
      userId: actorId,
      entityType: "unit",
      entityId: id,
      details: { propertyId: unit.propertyId, unitNumber: unit.unitNumber },
      request,
    });
  });
}
