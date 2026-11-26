import {
  AVAILABLE_STATUSES,
  OVERLAP_DECLINE_REASON,
  ViewingCreate,
  businessDate,
  overlaps,
  viewingStart,
} from "@unitkeeper/shared";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyRequest } from "fastify";
import type { z } from "zod";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import {
  notificationDeliveries,
  properties,
  prospects,
  units,
  users,
  viewings,
} from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { AppError, notFound } from "../../lib/errors.ts";
import { newId } from "../../lib/security.ts";
import type { Mailer } from "../../mail/mailer.ts";
import { activeAdmins, notify } from "../notifications/service.ts";
import type { Viewer } from "../properties/service.ts";
import { sendPendingEmails } from "../reminders/run.ts";

// US-27 Book a viewing, US-38 Approve viewing requests, US-28 the three scenarios (FR-VIEW-001 to -004, -008,
// -009, -011 to -014, -016; FR-ACL-003; FR-NOT-007; CR-006). Moving a viewing, handover, outcomes and the "unit no
// longer available" flags follow in PR 4 (US-29/30, FR-VIEW-015/017).

export interface ViewingDeps {
  db: Db;
  clock: Clock;
  mailer: Mailer;
  appUrl: string;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Writer = Pick<Db, "insert" | "select" | "update">;

/** The statuses of a viewing that is still to happen: a request or an approved viewing. */
export const ACTIVE = ["requested", "scheduled"] as const;

const fieldRefused = (path: string, code: string) =>
  new AppError(400, "VALIDATION_FAILED", "errors.validation", { fields: [{ path, code }] });
/** FR-VIEW-014: an Agent can't request a time when the unit already has an approved viewing. */
const slotBusy = () => new AppError(409, "SLOT_BUSY", "errors.viewings.slotBusy");
const notRequested = () => new AppError(409, "NOT_A_REQUEST", "errors.viewings.notRequested");
const notActive = () => new AppError(409, "VIEWING_CLOSED", "errors.viewings.closed");
const alreadyStarted = () => new AppError(409, "VIEWING_STARTED", "errors.viewings.started");
/** FR-VIEW-008/009: valid, but asks to be confirmed first. */
const needsConfirm = (warnings: Warning[]) =>
  new AppError(422, "VIEWING_WARNINGS", "errors.viewings.warnings", { warnings });

export type Warning =
  | { code: "ATTENDING_OVERLAP"; startsAt: string; durationMin: number }
  | { code: "UNIT_OVERLAP"; startsAt: string; durationMin: number }
  | { code: "UNIT_NOT_AVAILABLE"; status: string };

const assigned = alias(users, "assigned");
const attending = alias(users, "attending");

const columns = {
  id: viewings.id,
  unitId: viewings.unitId,
  unitNumber: units.unitNumber,
  propertyName: properties.name,
  startsAt: viewings.startsAt,
  durationMin: viewings.durationMin,
  status: viewings.status,
  assignedUserId: viewings.assignedUserId,
  assignedName: assigned.displayName,
  assignedRole: assigned.role,
  attendingUserId: viewings.attendingUserId,
  attendingName: attending.displayName,
  attendingRole: attending.role,
  decisionReason: viewings.decisionReason,
  decidedAt: viewings.decidedAt,
  notes: viewings.notes,
  createdBy: viewings.createdBy,
  createdAt: viewings.createdAt,
  prospectName: prospects.name,
  prospectPhone: prospects.phone,
  preferredMoveIn: prospects.preferredMoveIn,
  budgetSen: prospects.budgetSen,
  occupants: prospects.occupants,
  prospectNotes: prospects.notes,
};

const base = (db: Pick<Db, "select">) =>
  db
    .select(columns)
    .from(viewings)
    .innerJoin(units, eq(units.id, viewings.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .innerJoin(assigned, eq(assigned.id, viewings.assignedUserId))
    .innerJoin(attending, eq(attending.id, viewings.attendingUserId))
    .innerJoin(prospects, eq(prospects.id, viewings.prospectId));

type Row = Awaited<ReturnType<ReturnType<typeof base>["where"]>>[number];

/** FR-ACL-003: Admins and the viewing's assigned and attending persons; nobody else, even another Agent. */
const involves = (viewer: Viewer, v: { assignedUserId: string; attendingUserId: string }) =>
  viewer.role === "admin" || v.assignedUserId === viewer.id || v.attendingUserId === viewer.id;

/** A viewing as the API shows it: the prospect's details only to those FR-ACL-003 allows (callers check). */
function view(row: Row) {
  return {
    id: row.id,
    unitId: row.unitId,
    unitNumber: row.unitNumber,
    propertyName: row.propertyName,
    startsAt: row.startsAt.toISOString(),
    durationMin: row.durationMin,
    status: row.status,
    assigned: { id: row.assignedUserId, name: row.assignedName, role: row.assignedRole },
    attending: { id: row.attendingUserId, name: row.attendingName, role: row.attendingRole },
    decisionReason: row.decisionReason,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    notes: row.notes,
    createdBy: row.createdBy,
    prospect: {
      name: row.prospectName,
      phone: row.prospectPhone,
      preferredMoveIn: row.preferredMoveIn,
      budgetSen: row.budgetSen,
      occupants: row.occupants,
      notes: row.prospectNotes,
    },
  };
}
export type ViewingView = ReturnType<typeof view>;

/** One viewing this viewer may see, or 404 (FR-ACL-003, FR-ACL-004). */
export async function getViewing(deps: Pick<ViewingDeps, "db">, viewer: Viewer, id: string) {
  const [row] = await base(deps.db).where(and(eq(viewings.id, id), isNull(units.deletedAt)));
  if (!row || !involves(viewer, row)) throw notFound();
  return view(row);
}

/**
 * FR-VIEW-011: viewings, soonest first. `upcoming` (the default): requests and approved viewings that haven't
 * ended; `past`: the rest, newest first (the last 100). Admins see all (or only their own with `mine`); an Agent
 * sees only the ones they are assigned to or attend (FR-CAL-002).
 */
export async function listViewings(
  deps: Pick<ViewingDeps, "db" | "clock">,
  viewer: Viewer,
  filter: { when?: "upcoming" | "past"; unitId?: string; mine?: boolean } = {},
) {
  const now = deps.clock.now();
  const ends = sql`${viewings.startsAt} + make_interval(mins => ${viewings.durationMin}::int)`;
  const upcoming = and(
    inArray(viewings.status, [...ACTIVE]),
    sql`${ends} > ${now.toISOString()}::timestamptz`,
  );
  const own = or(eq(viewings.assignedUserId, viewer.id), eq(viewings.attendingUserId, viewer.id));
  const rows = await base(deps.db)
    .where(
      and(
        isNull(units.deletedAt),
        filter.when === "past" ? sql`NOT (${upcoming})` : upcoming,
        filter.unitId ? eq(viewings.unitId, filter.unitId) : undefined,
        viewer.role !== "admin" || filter.mine ? own : undefined,
      ),
    )
    .orderBy(filter.when === "past" ? desc(viewings.startsAt) : asc(viewings.startsAt))
    .limit(filter.when === "past" ? 100 : 500);
  return rows.map(view);
}

/** A unit the viewer may book, or 404: an Agent only an available one (FR-ACL-002). */
async function bookableUnit(db: Pick<Db, "select">, viewer: Viewer, unitId: string) {
  const [unit] = await db
    .select({
      id: units.id,
      status: units.status,
      unitNumber: units.unitNumber,
      propertyName: properties.name,
    })
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(
      and(
        eq(units.id, unitId),
        isNull(units.deletedAt),
        isNull(properties.deletedAt),
        viewer.role === "admin" ? undefined : inArray(units.status, [...AVAILABLE_STATUSES]),
      ),
    );
  if (!unit) throw notFound();
  return unit;
}

/** The unit's requests and approved viewings that day (Malaysia), for the slots and the overlap checks. */
async function unitDay(db: Pick<Db, "select">, unitId: string, date: string) {
  return db
    .select({
      id: viewings.id,
      startsAt: viewings.startsAt,
      durationMin: viewings.durationMin,
      status: viewings.status,
      assignedUserId: viewings.assignedUserId,
      attendingUserId: viewings.attendingUserId,
    })
    .from(viewings)
    .where(
      and(
        eq(viewings.unitId, unitId),
        inArray(viewings.status, [...ACTIVE]),
        // A whole Malaysian day, with 4 hours either side for viewings that start the day before or run late.
        gt(viewings.startsAt, new Date(viewingStart(date, "00:00").getTime() - 4 * 3600_000)),
        lte(viewings.startsAt, new Date(viewingStart(date, "23:59").getTime() + 4 * 3600_000)),
      ),
    )
    .orderBy(asc(viewings.startsAt));
}

/**
 * FR-VIEW-014: the unit's taken times that day: `busy` (an approved viewing) or `pending` (a request), with no
 * names or prospects. `mine` marks the viewer's own, so they can tell them apart.
 */
export async function slots(deps: Pick<ViewingDeps, "db">, viewer: Viewer, unitId: string, date: string) {
  await bookableUnit(deps.db, viewer, unitId);
  const rows = await unitDay(deps.db, unitId, date);
  return rows
    .filter((r) => businessDate(r.startsAt) === date)
    .map((r) => ({
      startsAt: r.startsAt.toISOString(),
      durationMin: r.durationMin,
      state: r.status === "scheduled" ? ("busy" as const) : ("pending" as const),
      mine: r.assignedUserId === viewer.id || r.attendingUserId === viewer.id,
    }));
}

/** An active user, or the field is refused (FR-VIEW-004: one assigned and one attending person, both active). */
async function activeUser(db: Pick<Db, "select">, id: string, path: string) {
  const [user] = await db
    .select({ id: users.id, name: users.displayName, role: users.role })
    .from(users)
    .where(and(eq(users.id, id), eq(users.status, "active")));
  if (!user) throw fieldRefused(path, "user");
  return user;
}

/** FR-VIEW-008: the attending person's other requests and viewings that overlap this time (any unit). */
async function attendingClashes(
  db: Pick<Db, "select">,
  userId: string,
  slot: { startsAt: Date; durationMin: number },
  except?: string,
) {
  const rows = await db
    .select({ id: viewings.id, startsAt: viewings.startsAt, durationMin: viewings.durationMin })
    .from(viewings)
    .where(
      and(
        eq(viewings.attendingUserId, userId),
        inArray(viewings.status, [...ACTIVE]),
        except ? ne(viewings.id, except) : undefined,
        gt(viewings.startsAt, new Date(slot.startsAt.getTime() - 4 * 3600_000)),
        lte(viewings.startsAt, new Date(slot.startsAt.getTime() + slot.durationMin * 60_000)),
      ),
    );
  return rows.filter((r) => overlaps(r, slot));
}

/**
 * FR-NOT-007/008: notifies these users about a viewing, in the app and by email (sent right after the change, not
 * in the morning digest). Only the unit, property, time and who: never the prospect (FR-NOT-009).
 */
async function tell(
  db: Writer,
  userIds: string[],
  kind: string,
  v: { id: string; unitNumber: string; propertyName: string; startsAt: Date; durationMin: number },
  today: string,
  extra: Record<string, string | null> = {},
) {
  const unique = [...new Set(userIds)];
  const created = await notify(db, unique, {
    kind,
    subjectId: v.id,
    forDate: today,
    params: {
      unitNumber: v.unitNumber,
      propertyName: v.propertyName,
      startsAt: v.startsAt.toISOString(),
      durationMin: v.durationMin,
      ...extra,
    },
    link: `/viewings/${v.id}`,
  });
  if (created.length > 0) {
    await db
      .insert(notificationDeliveries)
      .values(created.map((n) => ({ id: newId(), notificationId: n.id, channel: "email" as const })))
      .onConflictDoNothing();
  }
  return created.length;
}

/** Emails being sent in the background, so tests (and a shutdown) can wait for them instead of guessing. */
const inFlight = new Set<Promise<unknown>>();

/** After a change: its emails go now. A mail problem never undoes the change; the retry job tries again. */
function sendNow(deps: ViewingDeps) {
  const sending: Promise<unknown> = sendPendingEmails(deps)
    .catch((err: unknown) => console.error("viewing emails:", err))
    .finally(() => inFlight.delete(sending));
  inFlight.add(sending);
}

/** Resolves once the emails started by earlier changes have been tried. */
export const emailsSettled = async () => {
  await Promise.all([...inFlight]);
};

/**
 * FR-VIEW-013: approving (or an Admin booking) a time declines the unit's other requests that overlap it, with
 * the standard reason, and tells their Agents.
 */
async function declineOverlapping(
  tx: Tx,
  deps: ViewingDeps,
  actorId: string,
  kept: {
    id: string;
    unitId: string;
    unitNumber: string;
    propertyName: string;
    startsAt: Date;
    durationMin: number;
  },
  sameDay: Awaited<ReturnType<typeof unitDay>>,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  const losing = sameDay.filter((r) => r.id !== kept.id && r.status === "requested" && overlaps(r, kept));
  for (const r of losing) {
    await tx
      .update(viewings)
      .set({
        status: "declined",
        decidedBy: actorId,
        decidedAt: now,
        decisionReason: OVERLAP_DECLINE_REASON,
        updatedAt: now,
      })
      .where(eq(viewings.id, r.id));
    await audit(tx, {
      action: "viewing.declined",
      userId: actorId,
      entityType: "viewing",
      entityId: r.id,
      details: { reason: OVERLAP_DECLINE_REASON, approved: kept.id },
      request,
    });
    await tell(
      tx,
      [r.assignedUserId, r.attendingUserId],
      "viewing_declined",
      { ...kept, id: r.id, startsAt: r.startsAt, durationMin: r.durationMin },
      businessDate(now),
      { reason: OVERLAP_DECLINE_REASON },
    );
  }
  return losing.length;
}

/**
 * US-27 (FR-VIEW-001 to -004, -008, -009, -012, -014): books a viewing with a new prospect. An Agent's booking is
 * a request for an available unit, theirs to attend; a time with an approved viewing of the unit is refused. An
 * Admin's is approved at once, assigned and attended by whoever they choose (themselves by default), and declines
 * the unit's requests that overlap it. Overlaps and an unavailable unit are warnings: refused once (422 with the
 * warnings), saved when sent again with `confirm`.
 */
export async function createViewing(
  deps: ViewingDeps,
  viewer: Viewer,
  input: z.output<typeof ViewingCreate>,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  const startsAt = viewingStart(input.date, input.startTime);
  if (startsAt <= now) throw fieldRefused("startTime", "past");
  const isAdmin = viewer.role === "admin";
  if (!isAdmin && (input.assignedUserId ?? viewer.id) !== viewer.id)
    throw fieldRefused("assignedUserId", "agent");
  if (!isAdmin && (input.attendingUserId ?? viewer.id) !== viewer.id)
    throw fieldRefused("attendingUserId", "agent");
  const assignedId = input.assignedUserId ?? viewer.id;
  const attendingId = input.attendingUserId ?? viewer.id;
  const slot = { startsAt, durationMin: input.durationMin };
  const id = newId();

  await deps.db.transaction(async (tx) => {
    const unit = await bookableUnit(tx, viewer, input.unitId);
    // One booking of a unit at a time, so two requests can't both pass the "busy" check together.
    await tx.select({ id: units.id }).from(units).where(eq(units.id, unit.id)).for("update");
    await activeUser(tx, assignedId, "assignedUserId");
    await activeUser(tx, attendingId, "attendingUserId");
    const sameDay = await unitDay(tx, unit.id, input.date);
    const approvedClash = sameDay.filter((r) => r.status === "scheduled" && overlaps(r, slot));
    if (!isAdmin && approvedClash.length > 0) throw slotBusy();

    const warnings: Warning[] = [];
    for (const c of await attendingClashes(tx, attendingId, slot)) {
      warnings.push({
        code: "ATTENDING_OVERLAP",
        startsAt: c.startsAt.toISOString(),
        durationMin: c.durationMin,
      });
    }
    for (const c of approvedClash) {
      warnings.push({ code: "UNIT_OVERLAP", startsAt: c.startsAt.toISOString(), durationMin: c.durationMin });
    }
    // FR-VIEW-009: only an Admin can pick a unit that isn't available (US-27: Agents can't).
    if (isAdmin && !(AVAILABLE_STATUSES as readonly string[]).includes(unit.status)) {
      warnings.push({ code: "UNIT_NOT_AVAILABLE", status: unit.status });
    }
    if (warnings.length > 0 && !input.confirm) throw needsConfirm(warnings);

    const prospectId = newId();
    await tx.insert(prospects).values({
      id: prospectId,
      name: input.prospect.name,
      phone: input.prospect.phone,
      preferredMoveIn: input.prospect.preferredMoveIn ?? null,
      budgetSen: input.prospect.budgetSen ?? null,
      occupants: input.prospect.occupants ?? null,
      notes: input.prospect.notes ?? null,
      createdBy: viewer.id,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(viewings).values({
      id,
      unitId: unit.id,
      prospectId,
      startsAt,
      durationMin: input.durationMin,
      assignedUserId: assignedId,
      attendingUserId: attendingId,
      status: isAdmin ? "scheduled" : "requested",
      decidedBy: isAdmin ? viewer.id : null,
      decidedAt: isAdmin ? now : null,
      notes: input.notes ?? null,
      createdBy: viewer.id,
      createdAt: now,
      updatedAt: now,
    });
    await audit(tx, {
      action: isAdmin ? "viewing.booked" : "viewing.requested",
      userId: viewer.id,
      entityType: "viewing",
      entityId: id,
      // No prospect details: they are personal data (the prospect is referred to by id).
      details: {
        unitId: unit.id,
        prospectId,
        startsAt: startsAt.toISOString(),
        durationMin: input.durationMin,
        assignedUserId: assignedId,
        attendingUserId: attendingId,
        warnings: warnings.map((w) => w.code),
      },
      request,
    });
    const v = { id, unitId: unit.id, unitNumber: unit.unitNumber, propertyName: unit.propertyName, ...slot };
    const today = businessDate(now);
    if (isAdmin) {
      await declineOverlapping(tx, deps, viewer.id, v, sameDay, request);
      // FR-NOT-007: the people it was booked for, if not the Admin themselves.
      await tell(
        tx,
        [assignedId, attendingId].filter((u) => u !== viewer.id),
        "viewing_scheduled",
        v,
        today,
      );
    } else {
      const [me] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, viewer.id));
      await tell(tx, await activeAdmins(tx), "viewing_requested", v, today, { byName: me?.name ?? null });
    }
  });
  sendNow(deps);
  return getViewing(deps, viewer, id);
}

/** The viewing, locked, with its unit's names; or 404. */
async function lockedViewing(tx: Tx, id: string) {
  const [row] = await tx
    .select({
      id: viewings.id,
      unitId: viewings.unitId,
      unitNumber: units.unitNumber,
      propertyName: properties.name,
      startsAt: viewings.startsAt,
      durationMin: viewings.durationMin,
      status: viewings.status,
      assignedUserId: viewings.assignedUserId,
      attendingUserId: viewings.attendingUserId,
    })
    .from(viewings)
    .innerJoin(units, eq(units.id, viewings.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(eq(viewings.id, id), isNull(units.deletedAt)))
    .for("update", { of: viewings });
  if (!row) throw notFound();
  return row;
}

/**
 * US-38 (FR-VIEW-012/013): an Admin approves a request. Refused if it has already started (it expires) or if the
 * unit has an approved viewing at an overlapping time; the unit's other requests overlapping it are declined.
 */
export async function approveViewing(
  deps: ViewingDeps,
  adminId: string,
  id: string,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  let declined = 0;
  await deps.db.transaction(async (tx) => {
    const v = await lockedViewing(tx, id);
    if (v.status !== "requested") throw notRequested();
    if (v.startsAt <= now) throw alreadyStarted();
    await tx.select({ id: units.id }).from(units).where(eq(units.id, v.unitId)).for("update");
    const sameDay = await unitDay(tx, v.unitId, businessDate(v.startsAt));
    if (sameDay.some((r) => r.id !== v.id && r.status === "scheduled" && overlaps(r, v))) throw slotBusy();
    await tx
      .update(viewings)
      .set({ status: "scheduled", decidedBy: adminId, decidedAt: now, decisionReason: null, updatedAt: now })
      .where(eq(viewings.id, id));
    await audit(tx, {
      action: "viewing.approved",
      userId: adminId,
      entityType: "viewing",
      entityId: id,
      request,
    });
    await tell(tx, [v.assignedUserId, v.attendingUserId], "viewing_approved", v, businessDate(now));
    declined = await declineOverlapping(tx, deps, adminId, v, sameDay, request);
  });
  sendNow(deps);
  return { viewing: await getViewing(deps, { id: adminId, role: "admin" }, id), declined };
}

/** US-38 (FR-VIEW-012): an Admin declines a request, with an optional reason its Agent sees. */
export async function declineViewing(
  deps: ViewingDeps,
  adminId: string,
  id: string,
  reason: string | null,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    const v = await lockedViewing(tx, id);
    if (v.status !== "requested") throw notRequested();
    await tx
      .update(viewings)
      .set({ status: "declined", decidedBy: adminId, decidedAt: now, decisionReason: reason, updatedAt: now })
      .where(eq(viewings.id, id));
    await audit(tx, {
      action: "viewing.declined",
      userId: adminId,
      entityType: "viewing",
      entityId: id,
      details: { reason },
      request,
    });
    await tell(tx, [v.assignedUserId, v.attendingUserId], "viewing_declined", v, businessDate(now), {
      reason,
    });
  });
  sendNow(deps);
  return getViewing(deps, { id: adminId, role: "admin" }, id);
}

/**
 * FR-VIEW-012: cancels a request or an approved viewing before it starts. The Agent it is assigned to may cancel
 * their own (every Admin is told); an Admin may cancel any (its assigned and attending persons are told).
 */
export async function cancelViewing(
  deps: ViewingDeps,
  viewer: Viewer,
  id: string,
  reason: string | null,
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    const v = await lockedViewing(tx, id);
    const isAdmin = viewer.role === "admin";
    if (!isAdmin && v.assignedUserId !== viewer.id) {
      // The attending person of someone else's viewing sees it, but it isn't theirs to cancel.
      if (v.attendingUserId !== viewer.id) throw notFound();
      throw new AppError(403, "NOT_ASSIGNED", "errors.viewings.notAssigned");
    }
    if (!(ACTIVE as readonly string[]).includes(v.status)) throw notActive();
    if (v.startsAt <= now) throw alreadyStarted();
    await tx
      .update(viewings)
      .set({ status: "cancelled", decisionReason: reason, updatedAt: now })
      .where(eq(viewings.id, id));
    await audit(tx, {
      action: "viewing.cancelled",
      userId: viewer.id,
      entityType: "viewing",
      entityId: id,
      details: { reason, was: v.status },
      request,
    });
    const told = isAdmin
      ? [v.assignedUserId, v.attendingUserId].filter((u) => u !== viewer.id)
      : (await activeAdmins(tx)).concat(v.attendingUserId !== viewer.id ? [v.attendingUserId] : []);
    await tell(tx, told, "viewing_cancelled", v, businessDate(now), { reason });
  });
  sendNow(deps);
  return getViewing(deps, viewer, id);
}

/**
 * FR-VIEW-016: requests nobody decided by their start time expire, and their Agent is told. The worker calls it
 * every minute; it is safe to run twice (only `requested` ones change).
 */
export async function expireRequests(deps: ViewingDeps) {
  const now = deps.clock.now();
  const expired = await deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(viewings)
      .set({ status: "expired", updatedAt: now })
      .where(and(eq(viewings.status, "requested"), lte(viewings.startsAt, now)))
      .returning({
        id: viewings.id,
        unitId: viewings.unitId,
        startsAt: viewings.startsAt,
        durationMin: viewings.durationMin,
        assignedUserId: viewings.assignedUserId,
        attendingUserId: viewings.attendingUserId,
      });
    for (const r of rows) {
      const [unit] = await tx
        .select({ unitNumber: units.unitNumber, propertyName: properties.name })
        .from(units)
        .innerJoin(properties, eq(properties.id, units.propertyId))
        .where(eq(units.id, r.unitId));
      await audit(tx, { action: "viewing.expired", userId: null, entityType: "viewing", entityId: r.id });
      await tell(
        tx,
        [r.assignedUserId, r.attendingUserId],
        "viewing_expired",
        { ...r, unitNumber: unit?.unitNumber ?? "", propertyName: unit?.propertyName ?? "" },
        businessDate(now),
      );
    }
    return rows.length;
  });
  if (expired > 0) sendNow(deps);
  return expired;
}

/**
 * FR-NOT-007: the viewing-day reminder, at the daily run: everyone assigned to or attending an approved viewing
 * today, once (one per viewing, person and day).
 */
export async function remindTodaysViewings(db: Writer, today: string) {
  const rows = await db
    .select({
      id: viewings.id,
      unitNumber: units.unitNumber,
      propertyName: properties.name,
      startsAt: viewings.startsAt,
      durationMin: viewings.durationMin,
      assignedUserId: viewings.assignedUserId,
      attendingUserId: viewings.attendingUserId,
    })
    .from(viewings)
    .innerJoin(units, eq(units.id, viewings.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(
      and(
        eq(viewings.status, "scheduled"),
        isNull(units.deletedAt),
        gte(viewings.startsAt, viewingStart(today, "00:00")),
        lte(viewings.startsAt, viewingStart(today, "23:59")),
      ),
    );
  let notified = 0;
  for (const v of rows) {
    notified += await tell(db, [v.assignedUserId, v.attendingUserId], "viewing_today", v, today);
  }
  return notified;
}

/**
 * Home and the digest (FR-DASH-001/002, FR-NOT-005): requests waiting for a decision, and today's approved
 * viewings, soonest first. Names of the users involved, never the prospect.
 */
export async function viewingsNeedingAttention(db: Pick<Db, "select">, now: Date, viewer?: Viewer) {
  const today = businessDate(now);
  const own =
    viewer && viewer.role !== "admin"
      ? or(eq(viewings.assignedUserId, viewer.id), eq(viewings.attendingUserId, viewer.id))
      : undefined;
  const rows = await base(db)
    .where(
      and(
        isNull(units.deletedAt),
        own,
        or(
          and(eq(viewings.status, "requested"), gt(viewings.startsAt, now)),
          and(
            eq(viewings.status, "scheduled"),
            gte(viewings.startsAt, viewingStart(today, "00:00")),
            lte(viewings.startsAt, viewingStart(today, "23:59")),
          ),
        ),
      ),
    )
    .orderBy(asc(viewings.startsAt));
  return {
    requests: rows.filter((r) => r.status === "requested").map(view),
    today: rows.filter((r) => r.status === "scheduled").map(view),
  };
}
