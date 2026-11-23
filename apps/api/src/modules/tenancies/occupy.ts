import { type IsoDate, businessDate } from "@unitkeeper/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { audit } from "../../audit/write.ts";
import type { Db } from "../../db/client.ts";
import { tenancies, unitStatusHistory, units } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { newId } from "../../lib/security.ts";
import { livedIn } from "../properties/status.ts";

/**
 * The statuses a started tenancy replaces with Occupied (FR-PROP-004). Notice Given too: that was the previous
 * renter leaving, and the new one has now moved in. Unavailable stays: an Admin took the unit off the market on
 * purpose, and changes it back by hand.
 */
const BEFORE_MOVE_IN = ["vacant", "reserved", "notice_given"] as const;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Marks one unit Occupied if a tenancy is lived in on `today` and the unit isn't already. Automatic, so the
 * history and audit entries have no person (changed_by NULL). Safe to run any number of times.
 */
export async function occupyIfStarted(tx: Tx, unitId: string, today: IsoDate, now: Date) {
  const [unit] = await tx
    .select({ status: units.status })
    .from(units)
    .where(and(eq(units.id, unitId), isNull(units.deletedAt)))
    .for("update");
  if (!unit || !(BEFORE_MOVE_IN as readonly string[]).includes(unit.status)) return false;
  const [tenancy] = await tx
    .select({ id: tenancies.id })
    .from(tenancies)
    .where(and(eq(tenancies.unitId, unitId), livedIn(today)))
    .limit(1);
  if (!tenancy) return false;

  await tx
    .update(units)
    .set({ status: "occupied", statusChangedAt: now, updatedAt: now })
    .where(eq(units.id, unitId));
  await tx.insert(unitStatusHistory).values({
    id: newId(),
    unitId,
    fromStatus: unit.status,
    toStatus: "occupied",
    changedBy: null,
    reason: "Tenancy started",
    changedAt: now,
  });
  await audit(tx, {
    action: "unit.status_changed",
    userId: null,
    entityType: "unit",
    entityId: unitId,
    details: {
      changes: { status: { from: unit.status, to: "occupied" } },
      tenancyId: tenancy.id,
      automatic: true,
    },
  });
  return true;
}

/**
 * The nightly job (00:00 MYT, FR-PROP-004): every unit whose tenancy has started becomes Occupied. Also run when
 * the worker starts, so a night the server was off is caught up. Returns how many units changed.
 */
export async function occupyStartedTenancies(deps: { db: Db; clock: Clock }) {
  const now = deps.clock.now();
  const today = businessDate(now);
  const candidates = await deps.db
    .selectDistinct({ unitId: units.id })
    .from(units)
    .innerJoin(tenancies, eq(tenancies.unitId, units.id))
    .where(and(isNull(units.deletedAt), inArray(units.status, [...BEFORE_MOVE_IN]), livedIn(today)));
  let changed = 0;
  for (const { unitId } of candidates) {
    // One transaction per unit: one unit's problem doesn't stop the others.
    if (await deps.db.transaction((tx) => occupyIfStarted(tx, unitId, today, now))) changed++;
  }
  return { today, changed };
}
