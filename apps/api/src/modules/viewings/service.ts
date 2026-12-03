import {
  AVAILABLE_STATUSES,
  OVERLAP_DECLINE_REASON,
  ViewingCreate,
  businessDate,
  overlaps,
  viewingStart,
} from "@unitkeeper/shared";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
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
const notStarted = () => new AppError(409, "VIEWING_NOT_STARTED", "errors.viewings.notStarted");
/** FR-VIEW-015: one change request at a time per viewing. */
const changePending = () => new AppError(409, "CHANGE_PENDING", "errors.viewings.changePending");
const notAssigned = () => new AppError(403, "NOT_ASSIGNED", "errors.viewings.notAssigned");
/** FR-VIEW-015: what a viewing's status reason says once an approved move or handover replaced it. */
export const REPLACED = "replaced";
/** FR-AUTH-011: what an Agent's requests say once the Agent was deactivated. */
export const DEACTIVATED = "deactivated";
/** FR-VIEW-015: what an open move or handover request says once the viewing it would change was cancelled. */
export const ORIGINAL_CANCELLED = "original_cancelled";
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
  replacesId: viewings.replacesId,
  changeKind: viewings.changeKind,
  duplicatedFromId: viewings.duplicatedFromId,
  unitUnavailable: viewings.unitUnavailable,
  needsReassignment: viewings.needsReassignment,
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
    replacesId: row.replacesId,
    // FR-VIEW-015: a request to change an approved viewing: "move" or "handover" (the Admin picks who attends).
    changeKind: row.changeKind as "move" | "handover" | null,
    duplicatedFromId: row.duplicatedFromId,
    // FR-VIEW-017: the unit stopped being available after this was booked.
    unitUnavailable: row.unitUnavailable,
    // FR-AUTH-011: someone on it was deactivated; an Admin chooses who takes it.
    needsReassignment: row.needsReassignment,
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

/** What a new viewing (or a request to change one) is: where, when, who, and which prospect. */
interface Booking {
  unitId: string;
  startsAt: Date;
  durationMin: number;
  assignedId: string;
  attendingId: string;
  /** An existing prospect (a move, handover or duplicate), or a new one. */
  prospect: { id: string } | z.output<typeof ViewingCreate>["prospect"];
  notes: string | null;
  confirm: boolean;
  /** FR-VIEW-015: the viewing this request would replace once approved; its own time doesn't count as taken. */
  replacesId?: string;
  /** FR-VIEW-010: the viewing it was duplicated from. */
  duplicatedFromId?: string;
  /** What the Admins are told about an Agent's request. */
  kind: "new" | "move" | "handover" | "duplicate";
}

/**
 * The one way a viewing is booked (US-27, FR-VIEW-001 to -004, -008 to -010, -012 to -015). An Admin's is approved
 * at once and declines the unit's overlapping requests; an Agent's is a request for an available unit, and a time
 * with an approved viewing of the unit is refused. Overlaps and an unavailable unit are warnings: refused once
 * (422 with the warnings), saved when sent again with `confirm`. Returns the new viewing's id.
 */
async function book(deps: ViewingDeps, viewer: Viewer, b: Booking, request?: FastifyRequest) {
  const now = deps.clock.now();
  if (b.startsAt <= now) throw fieldRefused("startTime", "past");
  const isAdmin = viewer.role === "admin";
  const slot = { startsAt: b.startsAt, durationMin: b.durationMin };
  const id = newId();
  await deps.db.transaction(async (tx) => {
    const unit = await bookableUnit(tx, viewer, b.unitId);
    // One booking of a unit at a time, so two requests can't both pass the "busy" check together.
    await tx.select({ id: units.id }).from(units).where(eq(units.id, unit.id)).for("update");
    await activeUser(tx, b.assignedId, "assignedUserId");
    await activeUser(tx, b.attendingId, "attendingUserId");
    const sameDay = (await unitDay(tx, unit.id, businessDate(b.startsAt))).filter(
      (r) => r.id !== b.replacesId,
    );
    const approvedClash = sameDay.filter((r) => r.status === "scheduled" && overlaps(r, slot));
    if (!isAdmin && approvedClash.length > 0) throw slotBusy();

    const warnings: Warning[] = [];
    for (const c of await attendingClashes(tx, b.attendingId, slot, b.replacesId)) {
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
    if (warnings.length > 0 && !b.confirm) throw needsConfirm(warnings);

    let prospectId: string;
    if ("id" in b.prospect) {
      prospectId = b.prospect.id;
    } else {
      prospectId = newId();
      await tx.insert(prospects).values({
        id: prospectId,
        name: b.prospect.name,
        phone: b.prospect.phone,
        preferredMoveIn: b.prospect.preferredMoveIn ?? null,
        budgetSen: b.prospect.budgetSen ?? null,
        occupants: b.prospect.occupants ?? null,
        notes: b.prospect.notes ?? null,
        createdBy: viewer.id,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx.insert(viewings).values({
      id,
      unitId: unit.id,
      prospectId,
      startsAt: b.startsAt,
      durationMin: b.durationMin,
      assignedUserId: b.assignedId,
      attendingUserId: b.attendingId,
      status: isAdmin ? "scheduled" : "requested",
      decidedBy: isAdmin ? viewer.id : null,
      decidedAt: isAdmin ? now : null,
      notes: b.notes,
      replacesId: b.replacesId ?? null,
      changeKind: b.kind === "move" || b.kind === "handover" ? b.kind : null,
      duplicatedFromId: b.duplicatedFromId ?? null,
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
        kind: b.kind,
        replacesId: b.replacesId ?? null,
        duplicatedFromId: b.duplicatedFromId ?? null,
        startsAt: b.startsAt.toISOString(),
        durationMin: b.durationMin,
        assignedUserId: b.assignedId,
        attendingUserId: b.attendingId,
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
        [b.assignedId, b.attendingId].filter((u) => u !== viewer.id),
        "viewing_scheduled",
        v,
        today,
      );
    } else {
      const [me] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, viewer.id));
      const kinds = {
        new: "viewing_requested",
        duplicate: "viewing_requested",
        move: "viewing_move_requested",
        handover: "viewing_handover_requested",
      } as const;
      await tell(tx, await activeAdmins(tx), kinds[b.kind], v, today, { byName: me?.name ?? null });
    }
  });
  sendNow(deps);
  return id;
}

/** US-27: books a viewing with a new prospect (see `book`). Only an Admin chooses who is assigned and attends. */
export async function createViewing(
  deps: ViewingDeps,
  viewer: Viewer,
  input: z.output<typeof ViewingCreate>,
  request?: FastifyRequest,
) {
  const isAdmin = viewer.role === "admin";
  if (!isAdmin && (input.assignedUserId ?? viewer.id) !== viewer.id)
    throw fieldRefused("assignedUserId", "agent");
  if (!isAdmin && (input.attendingUserId ?? viewer.id) !== viewer.id)
    throw fieldRefused("attendingUserId", "agent");
  const id = await book(
    deps,
    viewer,
    {
      unitId: input.unitId,
      startsAt: viewingStart(input.date, input.startTime),
      durationMin: input.durationMin,
      assignedId: input.assignedUserId ?? viewer.id,
      attendingId: input.attendingUserId ?? viewer.id,
      prospect: input.prospect,
      notes: input.notes ?? null,
      confirm: !!input.confirm,
      kind: "new",
    },
    request,
  );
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
      prospectId: viewings.prospectId,
      replacesId: viewings.replacesId,
      changeKind: viewings.changeKind,
      notes: viewings.notes,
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
  input: { attendingUserId?: string; confirm?: boolean } = {},
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  let declined = 0;
  await deps.db.transaction(async (tx) => {
    const v = await lockedViewing(tx, id);
    if (v.status !== "requested") throw notRequested();
    if (v.startsAt <= now) throw alreadyStarted();
    // US-29 (CR-006): an Agent asks for a handover; the Admin chooses who attends instead, when approving.
    if (v.changeKind === "handover") {
      if (!input.attendingUserId) throw fieldRefused("attendingUserId", "required");
      await activeUser(tx, input.attendingUserId, "attendingUserId");
      // As when an Admin hands over directly: warn if they already attend another viewing then (not the one
      // this request replaces).
      const clashes = (await attendingClashes(tx, input.attendingUserId, v, id)).filter(
        (c) => c.id !== v.replacesId,
      );
      if (clashes.length > 0 && !input.confirm) {
        throw needsConfirm(
          clashes.map((c) => ({
            code: "ATTENDING_OVERLAP" as const,
            startsAt: c.startsAt.toISOString(),
            durationMin: c.durationMin,
          })),
        );
      }
      await tx
        .update(viewings)
        .set({ attendingUserId: input.attendingUserId, updatedAt: now })
        .where(eq(viewings.id, id));
      v.attendingUserId = input.attendingUserId;
    }
    await tx.select({ id: units.id }).from(units).where(eq(units.id, v.unitId)).for("update");
    // FR-VIEW-015: the viewing a move or handover request replaces doesn't count as taking its own old time.
    const sameDay = (await unitDay(tx, v.unitId, businessDate(v.startsAt))).filter(
      (r) => r.id !== v.replacesId,
    );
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
      details: { replaces: v.replacesId },
      request,
    });
    const told = [v.assignedUserId, v.attendingUserId];
    if (v.replacesId) {
      // The original gives way to its approved replacement (a new time, or a new attending person).
      const [old] = await tx
        .update(viewings)
        .set({ status: "cancelled", decisionReason: REPLACED, updatedAt: now })
        .where(and(eq(viewings.id, v.replacesId), inArray(viewings.status, [...ACTIVE])))
        .returning({ attendingUserId: viewings.attendingUserId });
      if (old) {
        await audit(tx, {
          action: "viewing.replaced",
          userId: adminId,
          entityType: "viewing",
          entityId: v.replacesId,
          details: { by: id },
          request,
        });
        // A handover: the person who was going is told too.
        told.push(old.attendingUserId);
      }
    }
    await tell(tx, told, "viewing_approved", v, businessDate(now));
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
    // FR-VIEW-015: a move or handover waiting for it has nothing left to change.
    const withdrawn = await tx
      .update(viewings)
      .set({ status: "cancelled", decisionReason: ORIGINAL_CANCELLED, updatedAt: now })
      .where(and(eq(viewings.replacesId, id), eq(viewings.status, "requested")))
      .returning({ id: viewings.id, assignedUserId: viewings.assignedUserId });
    for (const w of withdrawn) {
      await audit(tx, {
        action: "viewing.cancelled",
        userId: viewer.id,
        entityType: "viewing",
        entityId: w.id,
        details: { reason: ORIGINAL_CANCELLED, original: id },
        request,
      });
    }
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

/** A move or handover request waiting for this viewing, if any (FR-VIEW-015: one at a time). */
export async function pendingChange(db: Pick<Db, "select">, id: string) {
  const [row] = await db
    .select({ id: viewings.id })
    .from(viewings)
    .where(and(eq(viewings.replacesId, id), eq(viewings.status, "requested")));
  return row?.id ?? null;
}

/**
 * FR-VIEW-017: an Agent's viewing whose unit stopped being available can't be moved or handed over by the Agent:
 * a clear refusal (not "not found", which would also be audited as a refused access).
 */
async function availableForAgent(db: Pick<Db, "select">, unitId: string) {
  const [unit] = await db.select({ status: units.status }).from(units).where(eq(units.id, unitId));
  if (!unit || !(AVAILABLE_STATUSES as readonly string[]).includes(unit.status)) {
    throw new AppError(409, "UNIT_NOT_AVAILABLE", "errors.viewings.unitNotAvailable");
  }
}

/** An approved viewing still to come that this viewer may change, locked; or the right refusal. */
async function changeable(tx: Tx, viewer: Viewer, id: string, now: Date) {
  const v = await lockedViewing(tx, id);
  if (viewer.role !== "admin") {
    if (v.assignedUserId !== viewer.id && v.attendingUserId !== viewer.id) throw notFound();
    if (v.assignedUserId !== viewer.id) throw notAssigned();
  }
  if (v.status !== "scheduled" && !(viewer.role === "admin" && v.status === "requested")) throw notActive();
  if (v.startsAt <= now) throw alreadyStarted();
  if (viewer.role !== "admin" && (await pendingChange(tx, id))) throw changePending();
  return v;
}

/**
 * FR-VIEW-001/015: a new time or length (and notes). An Admin changes the viewing itself (its people are told); the
 * Agent it is assigned to asks for it: a new request linked to the original, which stays until an Admin approves
 * the new one. Warnings as when booking.
 */
export async function changeViewing(
  deps: ViewingDeps,
  viewer: Viewer,
  id: string,
  input: {
    date?: string;
    startTime?: string;
    durationMin?: number;
    notes?: string | null;
    confirm?: boolean;
  },
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  const current = await deps.db.transaction((tx) => changeable(tx, viewer, id, now));
  const date = input.date ?? businessDate(current.startsAt);
  const time =
    input.startTime ??
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kuala_Lumpur",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(current.startsAt);
  const startsAt = viewingStart(date, time);
  const durationMin = input.durationMin ?? current.durationMin;
  if (viewer.role !== "admin") {
    await availableForAgent(deps.db, current.unitId);
    const newId_ = await book(
      deps,
      viewer,
      {
        unitId: current.unitId,
        startsAt,
        durationMin,
        assignedId: current.assignedUserId,
        attendingId: current.attendingUserId,
        prospect: { id: current.prospectId },
        notes: input.notes === undefined ? current.notes : input.notes,
        confirm: !!input.confirm,
        replacesId: current.id,
        kind: "move",
      },
      request,
    );
    return getViewing(deps, viewer, newId_);
  }
  if (startsAt <= now) throw fieldRefused("startTime", "past");
  const slot = { startsAt, durationMin };
  await deps.db.transaction(async (tx) => {
    const v = await lockedViewing(tx, id);
    await tx.select({ id: units.id }).from(units).where(eq(units.id, v.unitId)).for("update");
    const sameDay = (await unitDay(tx, v.unitId, date)).filter((r) => r.id !== id);
    const warnings: Warning[] = [];
    for (const c of await attendingClashes(tx, v.attendingUserId, slot, id)) {
      warnings.push({
        code: "ATTENDING_OVERLAP",
        startsAt: c.startsAt.toISOString(),
        durationMin: c.durationMin,
      });
    }
    for (const c of sameDay.filter((r) => r.status === "scheduled" && overlaps(r, slot))) {
      warnings.push({ code: "UNIT_OVERLAP", startsAt: c.startsAt.toISOString(), durationMin: c.durationMin });
    }
    if (warnings.length > 0 && !input.confirm) throw needsConfirm(warnings);
    const moved = startsAt.getTime() !== v.startsAt.getTime() || durationMin !== v.durationMin;
    await tx
      .update(viewings)
      .set({
        startsAt,
        durationMin,
        notes: input.notes === undefined ? v.notes : input.notes,
        updatedAt: now,
      })
      .where(eq(viewings.id, id));
    await audit(tx, {
      action: "viewing.changed",
      userId: viewer.id,
      entityType: "viewing",
      entityId: id,
      details: {
        changes: {
          startsAt: { from: v.startsAt.toISOString(), to: startsAt.toISOString() },
          durationMin: { from: v.durationMin, to: durationMin },
        },
      },
      request,
    });
    if (moved) {
      const after = { ...v, ...slot };
      if (v.status === "scheduled") await declineOverlapping(tx, deps, viewer.id, after, sameDay, request);
      await tell(
        tx,
        [v.assignedUserId, v.attendingUserId].filter((u) => u !== viewer.id),
        "viewing_moved",
        after,
        businessDate(now),
      );
    }
  });
  sendNow(deps);
  return getViewing(deps, viewer, id);
}

/**
 * US-29 (FR-VIEW-006/015): someone else attends. An Admin hands it over at once, to any active user, and may also
 * change who is assigned (to reassign a deactivated Agent's viewing, FR-AUTH-011); everyone involved is told. The
 * Agent it is assigned to asks instead: a request linked to the original, which stays theirs until an Admin
 * approves. Nobody else may.
 */
export async function handOver(
  deps: ViewingDeps,
  viewer: Viewer,
  id: string,
  input: { attendingUserId?: string; assignedUserId?: string; note?: string | null; confirm?: boolean },
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  const current = await deps.db.transaction((tx) => changeable(tx, viewer, id, now));
  if (viewer.role !== "admin") {
    // CR-006 (FR-ACL-002): Agents never see the list of users, so the Agent only asks; the Admin picks who
    // attends when approving. Until then the request keeps the current people.
    if (input.attendingUserId) throw fieldRefused("attendingUserId", "agent");
    if (input.assignedUserId) throw fieldRefused("assignedUserId", "agent");
    await availableForAgent(deps.db, current.unitId);
    const newId_ = await book(
      deps,
      viewer,
      {
        unitId: current.unitId,
        startsAt: current.startsAt,
        durationMin: current.durationMin,
        assignedId: current.assignedUserId,
        attendingId: current.attendingUserId,
        prospect: { id: current.prospectId },
        // The Agent's note for the Admin is added after the viewing's notes, which are kept.
        notes: input.note ? [current.notes, input.note].filter(Boolean).join("\n") : current.notes,
        confirm: true,
        replacesId: current.id,
        kind: "handover",
      },
      request,
    );
    return getViewing(deps, viewer, newId_);
  }
  if (!input.attendingUserId) throw fieldRefused("attendingUserId", "required");
  const attendingId = input.attendingUserId;
  const assignedId = input.assignedUserId ?? current.assignedUserId;
  await deps.db.transaction(async (tx) => {
    const v = await lockedViewing(tx, id);
    await activeUser(tx, attendingId, "attendingUserId");
    await activeUser(tx, assignedId, "assignedUserId");
    const warnings: Warning[] = [];
    for (const c of await attendingClashes(tx, attendingId, v, id)) {
      warnings.push({
        code: "ATTENDING_OVERLAP",
        startsAt: c.startsAt.toISOString(),
        durationMin: c.durationMin,
      });
    }
    if (warnings.length > 0 && !input.confirm) throw needsConfirm(warnings);
    await tx
      .update(viewings)
      .set({
        attendingUserId: attendingId,
        assignedUserId: assignedId,
        // Both people are active again: nothing left to reassign.
        needsReassignment: false,
        updatedAt: now,
      })
      .where(eq(viewings.id, id));
    await audit(tx, {
      action: "viewing.handed_over",
      userId: viewer.id,
      entityType: "viewing",
      entityId: id,
      details: {
        attending: { from: v.attendingUserId, to: attendingId },
        assigned: { from: v.assignedUserId, to: assignedId },
      },
      request,
    });
    await tell(
      tx,
      [v.assignedUserId, v.attendingUserId, attendingId, assignedId].filter((u) => u !== viewer.id),
      "viewing_handed_over",
      v,
      businessDate(now),
    );
  });
  sendNow(deps);
  return getViewing(deps, viewer, id);
}

/** FR-VIEW-005: what a viewing came to, recorded by whoever attended (or an Admin) once it has started. */
export const OUTCOMES = [
  "completed_interested",
  "completed_not_interested",
  "no_show",
  "cancelled",
  "converted",
] as const;

/**
 * US-30 (FR-VIEW-005): records how the viewing went. Only after it has started, by its attending person or an
 * Admin; it can be corrected later. `converted` (the prospect wants to rent) tells every Admin, in the app and by
 * email, without the prospect's details; an Admin then sets the unit to Reserved.
 */
export async function recordOutcome(
  deps: ViewingDeps,
  viewer: Viewer,
  id: string,
  outcome: (typeof OUTCOMES)[number],
  request?: FastifyRequest,
) {
  const now = deps.clock.now();
  await deps.db.transaction(async (tx) => {
    const v = await lockedViewing(tx, id);
    if (viewer.role !== "admin") {
      if (v.assignedUserId !== viewer.id && v.attendingUserId !== viewer.id) throw notFound();
      if (v.attendingUserId !== viewer.id)
        throw new AppError(403, "NOT_ATTENDING", "errors.viewings.notAttending");
    }
    const done = (OUTCOMES as readonly string[]).includes(v.status) && v.status !== "cancelled";
    if (v.status !== "scheduled" && !done) throw notActive();
    if (v.startsAt > now) throw notStarted();
    await tx.update(viewings).set({ status: outcome, updatedAt: now }).where(eq(viewings.id, id));
    await audit(tx, {
      action: "viewing.outcome",
      userId: viewer.id,
      entityType: "viewing",
      entityId: id,
      details: { from: v.status, to: outcome },
      request,
    });
    if (outcome === "converted" && v.status !== "converted") {
      const [attendee] = await tx
        .select({ name: users.displayName })
        .from(users)
        .where(eq(users.id, v.attendingUserId));
      await tell(tx, await activeAdmins(tx), "viewing_converted", v, businessDate(now), {
        byName: attendee?.name ?? null,
      });
    }
  });
  sendNow(deps);
  return getViewing(deps, viewer, id);
}

/**
 * FR-VIEW-010: the same prospect wants to see another unit: a new viewing of that unit, starting when this one
 * ends, with the same length and people. Like any booking: an Agent's is a request for an available unit.
 */
export async function duplicateViewing(
  deps: ViewingDeps,
  viewer: Viewer,
  id: string,
  input: { unitId: string; confirm?: boolean },
  request?: FastifyRequest,
) {
  const original = await getViewing(deps, viewer, id);
  const ends = new Date(new Date(original.startsAt).getTime() + original.durationMin * 60_000);
  const [row] = await deps.db
    .select({ prospectId: viewings.prospectId })
    .from(viewings)
    .where(eq(viewings.id, id));
  const newId_ = await book(
    deps,
    viewer,
    {
      unitId: input.unitId,
      startsAt: ends,
      durationMin: original.durationMin,
      assignedId: viewer.role === "admin" ? original.assigned.id : viewer.id,
      attendingId: viewer.role === "admin" ? original.attending.id : viewer.id,
      prospect: { id: row!.prospectId },
      notes: null,
      confirm: !!input.confirm,
      duplicatedFromId: id,
      kind: "duplicate",
    },
    request,
  );
  return getViewing(deps, viewer, newId_);
}

/**
 * FR-VIEW-017: a unit's requests and approved viewings still to come, for an Admin about to change the unit away
 * from Vacant or Notice Given.
 */
export async function upcomingForUnit(db: Pick<Db, "select">, unitId: string, now: Date) {
  const rows = await base(db)
    .where(
      and(
        eq(viewings.unitId, unitId),
        inArray(viewings.status, [...ACTIVE]),
        sql`${viewings.startsAt} + make_interval(mins => ${viewings.durationMin}::int) > ${now.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(asc(viewings.startsAt));
  return rows.map(view);
}

/**
 * FR-VIEW-017: once confirmed, the unit's viewings to come are flagged "unit no longer available" (not cancelled),
 * and the Agents on them are told; they see a pop-up the next time they open the app, and keep read-only access to
 * the unit until their viewing ends. Runs inside the status change's transaction.
 */
export async function flagUnitUnavailable(tx: Tx, unitId: string, now: Date) {
  const upcoming = await upcomingForUnit(tx, unitId, now);
  if (upcoming.length === 0) return 0;
  await tx
    .update(viewings)
    .set({ unitUnavailable: true, updatedAt: now })
    .where(
      inArray(
        viewings.id,
        upcoming.map((v) => v.id),
      ),
    );
  for (const v of upcoming) {
    const agents = [v.assigned, v.attending].filter((p) => p.role === "agent").map((p) => p.id);
    await tell(
      tx,
      agents,
      "viewing_unit_unavailable",
      { ...v, startsAt: new Date(v.startsAt) },
      businessDate(now),
    );
  }
  return upcoming.length;
}

/**
 * FR-AUTH-011 (CR-006): when an Agent is deactivated, their requests are cancelled and their approved viewings to
 * come are flagged for an Admin to reassign. Runs inside the deactivation's transaction.
 */
export async function onAgentDeactivated(tx: Tx, userId: string, now: Date) {
  const theirs = or(eq(viewings.assignedUserId, userId), eq(viewings.attendingUserId, userId));
  const cancelled = await tx
    .update(viewings)
    .set({ status: "cancelled", decisionReason: DEACTIVATED, updatedAt: now })
    .where(and(theirs, eq(viewings.status, "requested")))
    .returning({ id: viewings.id });
  const flagged = await tx
    .update(viewings)
    .set({ needsReassignment: true, updatedAt: now })
    .where(and(theirs, eq(viewings.status, "scheduled"), gt(viewings.startsAt, now)))
    .returning({ id: viewings.id });
  return { cancelled: cancelled.length, flagged: flagged.length };
}

/** FR-AUTH-011: approved viewings to come that an Admin must reassign, for Home. */
export async function needingReassignment(db: Pick<Db, "select">, now: Date) {
  const rows = await base(db)
    .where(
      and(
        isNull(units.deletedAt),
        eq(viewings.needsReassignment, true),
        eq(viewings.status, "scheduled"),
        gt(viewings.startsAt, now),
      ),
    )
    .orderBy(asc(viewings.startsAt));
  return rows.map(view);
}

/**
 * US-29: who a viewing can be handed to: active users, names and roles only (an Agent needs this list too, and
 * gets nothing else about users).
 */
export async function people(db: Pick<Db, "select">) {
  return db
    .select({ id: users.id, name: users.displayName, role: users.role })
    .from(users)
    .where(eq(users.status, "active"))
    .orderBy(asc(users.displayName));
}

/** FR-VIEW-017: the unit is available again, so its viewings to come lose the "unit no longer available" flag. */
export async function clearUnitUnavailable(tx: Tx, unitId: string, now: Date) {
  await tx
    .update(viewings)
    .set({ unitUnavailable: false, updatedAt: now })
    .where(
      and(
        eq(viewings.unitId, unitId),
        eq(viewings.unitUnavailable, true),
        inArray(viewings.status, [...ACTIVE]),
      ),
    );
}

/**
 * US-31 (FR-CAL-002/003/005): viewings in a date range (Malaysia days, `to` included), for the calendar. An Admin
 * sees every one (or one Agent's, `agentId`: assigned or attending); an Agent only their own. Declined, expired
 * and cancelled ones are left out.
 */
export async function viewingsBetween(
  db: Pick<Db, "select">,
  viewer: Viewer,
  range: { from: string; to: string },
  filter: { agentId?: string; propertyId?: string } = {},
) {
  const own = (id: string) => or(eq(viewings.assignedUserId, id), eq(viewings.attendingUserId, id));
  const rows = await base(db)
    .where(
      and(
        isNull(units.deletedAt),
        notInArray(viewings.status, ["declined", "expired", "cancelled"]),
        gte(viewings.startsAt, viewingStart(range.from, "00:00")),
        lte(viewings.startsAt, viewingStart(range.to, "23:59")),
        viewer.role === "admin" ? (filter.agentId ? own(filter.agentId) : undefined) : own(viewer.id),
        filter.propertyId ? eq(units.propertyId, filter.propertyId) : undefined,
      ),
    )
    .orderBy(asc(viewings.startsAt));
  return rows.map(view);
}

/**
 * FR-CAL-002 (CR-006): for an Agent's calendar, other people's requests and approved viewings of the units they
 * may see, as time slots only: no names, no prospect.
 */
export async function othersSlotsBetween(
  db: Pick<Db, "select">,
  agentId: string,
  range: { from: string; to: string },
  filter: { propertyId?: string } = {},
) {
  const rows = await db
    .select({
      startsAt: viewings.startsAt,
      durationMin: viewings.durationMin,
      status: viewings.status,
      unitId: viewings.unitId,
      unitNumber: units.unitNumber,
      propertyName: properties.name,
    })
    .from(viewings)
    .innerJoin(units, eq(units.id, viewings.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(
      and(
        isNull(units.deletedAt),
        inArray(units.status, [...AVAILABLE_STATUSES]),
        inArray(viewings.status, [...ACTIVE]),
        ne(viewings.assignedUserId, agentId),
        ne(viewings.attendingUserId, agentId),
        gte(viewings.startsAt, viewingStart(range.from, "00:00")),
        lte(viewings.startsAt, viewingStart(range.to, "23:59")),
        filter.propertyId ? eq(units.propertyId, filter.propertyId) : undefined,
      ),
    )
    .orderBy(asc(viewings.startsAt));
  return rows.map((r) => ({
    startsAt: r.startsAt.toISOString(),
    durationMin: r.durationMin,
    state: r.status === "scheduled" ? ("busy" as const) : ("pending" as const),
    unitId: r.unitId,
    unitNumber: r.unitNumber,
    propertyName: r.propertyName,
  }));
}

/**
 * US-32 (FR-SRCH-001/002): prospects whose name contains the text (case-insensitive, Chinese as typed) or whose
 * phone contains its digits, each with their latest viewing to open. An Admin finds every prospect; an Agent only
 * those of viewings they are assigned to or attend (CR-006). At most 20.
 */
export async function searchProspects(db: Pick<Db, "select">, viewer: Viewer, text: string) {
  const q = text.trim();
  if (!q) return [];
  const digits = q.replace(/\D/g, "");
  // A typed % or _ is looked for as itself, not as a wildcard.
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await base(db)
    .where(
      and(
        isNull(units.deletedAt),
        or(
          ilike(prospects.name, like),
          // A phone only when it looks like one: "B-12-3" is a unit, not the digits 123.
          digits.length >= 3 && /^[+\d\s-]+$/.test(q)
            ? sql`regexp_replace(${prospects.phone}, '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`
            : undefined,
        ),
        viewer.role === "admin"
          ? undefined
          : or(eq(viewings.assignedUserId, viewer.id), eq(viewings.attendingUserId, viewer.id)),
      ),
    )
    .orderBy(desc(viewings.startsAt))
    .limit(200);
  // One row per prospect: their latest viewing.
  const seen = new Set<string>();
  const out: {
    viewingId: string;
    name: string;
    phone: string;
    unitNumber: string;
    propertyName: string;
    startsAt: string;
    status: string;
  }[] = [];
  for (const r of rows) {
    const key = `${r.prospectName}|${r.prospectPhone}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      viewingId: r.id,
      name: r.prospectName,
      phone: r.prospectPhone,
      unitNumber: r.unitNumber,
      propertyName: r.propertyName,
      startsAt: r.startsAt.toISOString(),
      status: r.status,
    });
    if (out.length === 20) break;
  }
  return out;
}

/**
 * FR-AUTH-011: when a user is reactivated, their approved viewings to come no longer need reassigning, once
 * everyone on them is active again. Their cancelled requests stay cancelled (they can request again).
 */
export async function onUserReactivated(tx: Tx, userId: string, now: Date) {
  const assignedUser = alias(users, "assigned_user");
  const attendingUser = alias(users, "attending_user");
  const rows = await tx
    .select({ id: viewings.id })
    .from(viewings)
    .innerJoin(assignedUser, eq(assignedUser.id, viewings.assignedUserId))
    .innerJoin(attendingUser, eq(attendingUser.id, viewings.attendingUserId))
    .where(
      and(
        eq(viewings.needsReassignment, true),
        or(eq(viewings.assignedUserId, userId), eq(viewings.attendingUserId, userId)),
        eq(assignedUser.status, "active"),
        eq(attendingUser.status, "active"),
        gt(viewings.startsAt, now),
      ),
    );
  if (rows.length === 0) return 0;
  await tx
    .update(viewings)
    .set({ needsReassignment: false, updatedAt: now })
    .where(
      inArray(
        viewings.id,
        rows.map((r) => r.id),
      ),
    );
  return rows.length;
}
