import { AUTOMATIC_REASONS, type IsoDate, type UnitStatus, businessDate } from "@unitkeeper/shared";
import { and, desc, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { tenancies, unitStatusHistory, units } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { newId } from "../../lib/security.ts";
import { livedIn } from "../properties/status.ts";

// FR-PROP-004: the automatic status changes. Occupied when a tenancy starts; Vacant when the renter has moved out
// and nobody else lives there. Automatic, so the history and audit entries have no person (changed_by NULL), and
// every function here is safe to run any number of times.

/**
 * The statuses a starting tenancy replaces with Occupied. Not Notice Given: that unit is still lived in by the
 * renter who gave notice (US-12 bug, fixed in US-14), and it settles when they move out. Not Unavailable: an
 * Admin took the unit off the market on purpose.
 */
const BEFORE_MOVE_IN = ["vacant", "reserved"] as const;
/** The statuses that mean "someone lives here", which a move-out settles. */
const LIVED_IN = ["occupied", "notice_given"] as const;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function setAutomatically(
  tx: Tx,
  unitId: string,
  change: { from: UnitStatus; to: UnitStatus; reason: string; tenancyId: string },
  now: Date,
) {
  await tx
    .update(units)
    .set({ status: change.to, statusChangedAt: now, updatedAt: now })
    .where(eq(units.id, unitId));
  await tx.insert(unitStatusHistory).values({
    id: newId(),
    unitId,
    fromStatus: change.from,
    toStatus: change.to,
    changedBy: null,
    reason: change.reason,
    changedAt: now,
  });
  await audit(tx, {
    action: "unit.status_changed",
    userId: null,
    entityType: "unit",
    entityId: unitId,
    details: {
      changes: { status: { from: change.from, to: change.to } },
      tenancyId: change.tenancyId,
      automatic: true,
    },
  });
}

/** The unit's status and the Malaysia date it last changed, locked for this transaction; undefined if none. */
async function lockedStatus(tx: Tx, unitId: string) {
  const [unit] = await tx
    .select({ status: units.status, changedAt: units.statusChangedAt })
    .from(units)
    .where(and(eq(units.id, unitId), isNull(units.deletedAt)))
    .for("update");
  return unit && { status: unit.status, changedOn: businessDate(unit.changedAt) };
}

/** A tenancy lived in on `today` in this unit, if any. */
async function livedInTenancy(tx: Tx, unitId: string, today: IsoDate) {
  const [row] = await tx
    .select({ id: tenancies.id })
    .from(tenancies)
    .where(and(eq(tenancies.unitId, unitId), livedIn(today)))
    .limit(1);
  return row;
}

/** Marks one Vacant or Reserved unit Occupied if a tenancy is lived in on `today`. */
export async function occupyIfStarted(tx: Tx, unitId: string, today: IsoDate, now: Date) {
  const status = (await lockedStatus(tx, unitId))?.status;
  if (!status || !(BEFORE_MOVE_IN as readonly string[]).includes(status)) return false;
  const tenancy = await livedInTenancy(tx, unitId, today);
  if (!tenancy) return false;
  await setAutomatically(
    tx,
    unitId,
    { from: status, to: "occupied", reason: AUTOMATIC_REASONS.tenancyStarted, tenancyId: tenancy.id },
    now,
  );
  return true;
}

/**
 * After a move-out on or before `today` (FR-TEN-006): an Occupied or Notice Given unit becomes Vacant if nobody
 * else lives there, or Occupied if another tenancy (a renewal, a new renter) already does.
 * Vacant whatever the dates: nobody lives there, even if the renter left before the unit's last status change
 * (a Notice Given set after an early, late-recorded move-out). Occupied only for a move-out on or after the last
 * status change: an older one was settled long ago, and must not undo a Notice Given set since for the current
 * renter.
 */
export async function settleAfterMoveOut(tx: Tx, unitId: string, today: IsoDate, now: Date) {
  const unit = await lockedStatus(tx, unitId);
  if (!unit || !(LIVED_IN as readonly string[]).includes(unit.status)) return false;
  const status = unit.status;
  const [movedOut] = await tx
    .select({ id: tenancies.id, moveOutDate: tenancies.moveOutDate })
    .from(tenancies)
    .where(
      and(
        eq(tenancies.unitId, unitId),
        isNull(tenancies.deletedAt),
        isNotNull(tenancies.moveOutDate),
        lte(tenancies.moveOutDate, today),
      ),
    )
    .orderBy(desc(tenancies.moveOutDate))
    .limit(1);
  if (!movedOut) return false;
  const next = await livedInTenancy(tx, unitId, today);
  if (next) {
    if (status === "occupied" || (movedOut.moveOutDate ?? "") < unit.changedOn) return false;
    await setAutomatically(
      tx,
      unitId,
      { from: status, to: "occupied", reason: AUTOMATIC_REASONS.tenancyStarted, tenancyId: next.id },
      now,
    );
    return true;
  }
  await setAutomatically(
    tx,
    unitId,
    { from: status, to: "vacant", reason: AUTOMATIC_REASONS.renterMovedOut, tenancyId: movedOut.id },
    now,
  );
  return true;
}

/**
 * Runs `settle` for each unit in its own transaction. One unit's problem (a lock timeout, a deadlock with an
 * Admin's change at midnight) doesn't stop the others: it is counted and named, and the next run tries again.
 */
async function eachUnit(db: Db, unitIds: string[], settle: (tx: Tx, unitId: string) => Promise<boolean>) {
  let changed = 0;
  const failed: { unitId: string; error: string }[] = [];
  for (const unitId of unitIds) {
    try {
      if (await db.transaction((tx) => settle(tx, unitId))) changed++;
    } catch (err) {
      failed.push({ unitId, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { changed, failed };
}

/** The nightly job's first half: every unit whose tenancy has started becomes Occupied. */
export async function occupyStartedTenancies(deps: { db: Db; clock: Clock }) {
  const now = deps.clock.now();
  const today = businessDate(now);
  const candidates = await deps.db
    .selectDistinct({ unitId: units.id })
    .from(units)
    .innerJoin(tenancies, eq(tenancies.unitId, units.id))
    .where(and(isNull(units.deletedAt), inArray(units.status, [...BEFORE_MOVE_IN]), livedIn(today)));
  const run = await eachUnit(
    deps.db,
    candidates.map((c) => c.unitId),
    (tx, unitId) => occupyIfStarted(tx, unitId, today, now),
  );
  return { today, ...run };
}

/** The nightly job's second half: units whose renter has moved out settle (Vacant, or Occupied by someone else). */
export async function settleMoveOuts(deps: { db: Db; clock: Clock }) {
  const now = deps.clock.now();
  const today = businessDate(now);
  const candidates = await deps.db
    .selectDistinct({ unitId: units.id })
    .from(units)
    .innerJoin(tenancies, eq(tenancies.unitId, units.id))
    .where(
      and(
        isNull(units.deletedAt),
        inArray(units.status, [...LIVED_IN]),
        isNull(tenancies.deletedAt),
        isNotNull(tenancies.moveOutDate),
        lte(tenancies.moveOutDate, today),
      ),
    );
  const run = await eachUnit(
    deps.db,
    candidates.map((c) => c.unitId),
    (tx, unitId) => settleAfterMoveOut(tx, unitId, today, now),
  );
  return { today, ...run };
}

/**
 * The nightly job (00:00 MYT, FR-PROP-004), also run when the worker starts so a night the server was off is
 * caught up: move-outs settle first, then started tenancies move in.
 */
export async function updateOccupancy(deps: { db: Db; clock: Clock }) {
  const vacated = await settleMoveOuts(deps);
  const occupied = await occupyStartedTenancies(deps);
  return {
    today: occupied.today,
    settled: vacated.changed,
    occupied: occupied.changed,
    failed: [...vacated.failed, ...occupied.failed],
  };
}

/**
 * CR-008: after a tenancy is deleted. If it was the one lived in today, an Occupied or Notice Given unit becomes
 * Vacant, unless another tenancy is lived in there. A tenancy not lived in today never changed the status, so
 * deleting it doesn't either (nor does it undo a status an Admin set by hand).
 */
export async function settleAfterDeletedTenancy(
  tx: Tx,
  deleted: { id: string; unitId: string; startDate: IsoDate; moveOutDate: IsoDate | null },
  today: IsoDate,
  now: Date,
) {
  const wasLivedIn =
    deleted.startDate <= today && (deleted.moveOutDate === null || deleted.moveOutDate > today);
  if (!wasLivedIn) return false;
  const unit = await lockedStatus(tx, deleted.unitId);
  if (!unit || !(LIVED_IN as readonly string[]).includes(unit.status)) return false;
  if (await livedInTenancy(tx, deleted.unitId, today)) return false;
  await setAutomatically(
    tx,
    deleted.unitId,
    { from: unit.status, to: "vacant", reason: AUTOMATIC_REASONS.tenancyDeleted, tenancyId: deleted.id },
    now,
  );
  return true;
}
