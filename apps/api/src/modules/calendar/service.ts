import { businessDate } from "@unitkeeper/shared";
import { and, asc, between, eq, isNull } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import { properties, rentPeriods, tenancies, units } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { paidByPeriod, withState } from "../payments/service.ts";
import type { Viewer } from "../properties/service.ts";
import { unsettledTenancies } from "../reminders/run.ts";
import { othersSlotsBetween, viewingsBetween } from "../viewings/service.ts";

// US-31 Calendar (FR-CAL-001 to -007): rent due and overdue, renewals and viewings, for a range of days. Admins see
// everything, filterable by Agent, property and type (FR-CAL-003); an Agent sees their own viewings and requests,
// and other people's only as time slots, never rent or renewals (FR-CAL-002, CR-006).

export interface CalendarDeps {
  db: Db;
  clock: Clock;
}

export const EVENT_TYPES = ["rent", "renewal", "viewing"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface CalendarQuery {
  from: string;
  to: string;
  types?: EventType[];
  agentId?: string;
  propertyId?: string;
}

/** FR-CAL-004: unpaid rent months due in the range: "due", or "overdue" once past their due date and still owed. */
async function rentEvents(db: Db, q: CalendarQuery, today: string) {
  const months = await db
    .select({
      id: rentPeriods.id,
      dueDate: rentPeriods.dueDate,
      amountSen: rentPeriods.amountSen,
      isMigrated: rentPeriods.isMigrated,
      cancelledAt: rentPeriods.cancelledAt,
      tenancyId: tenancies.id,
      unitId: units.id,
      unitNumber: units.unitNumber,
      propertyName: properties.name,
    })
    .from(rentPeriods)
    .innerJoin(tenancies, eq(tenancies.id, rentPeriods.tenancyId))
    .innerJoin(units, eq(units.id, tenancies.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(
      and(
        isNull(tenancies.deletedAt),
        isNull(rentPeriods.cancelledAt),
        eq(rentPeriods.isMigrated, false),
        between(rentPeriods.dueDate, q.from, q.to),
        q.propertyId ? eq(units.propertyId, q.propertyId) : undefined,
      ),
    )
    .orderBy(asc(rentPeriods.dueDate));
  const paid = await paidByPeriod(
    db,
    months.map((m) => m.id),
  );
  return months.flatMap((m) => {
    const state = withState(m, paid.get(m.id) ?? 0, today);
    if (state.status === "paid" || state.status === "cancelled") return [];
    return [
      {
        type: m.dueDate < today ? ("rent_overdue" as const) : ("rent_due" as const),
        date: m.dueDate,
        rentPeriodId: m.id,
        tenancyId: m.tenancyId,
        unitId: m.unitId,
        unitNumber: m.unitNumber,
        propertyName: m.propertyName,
        amountSen: state.remainingSen,
        daysOverdue: state.daysOverdue,
      },
    ];
  });
}

/** FR-CAL-004: tenancies ending in the range that nobody renewed or closed, on their end date. */
async function renewalEvents(db: Db, q: CalendarQuery) {
  const ending = await unsettledTenancies(db, q.from, q.to, {});
  return ending
    .filter((t) => !q.propertyId || t.propertyId === q.propertyId)
    .map((t) => ({
      type: "renewal" as const,
      date: t.endDate,
      tenancyId: t.id,
      unitId: t.unitId,
      unitNumber: t.unitNumber,
      propertyName: t.propertyName,
    }));
}

/**
 * US-31: the calendar's events for `from`–`to` (Malaysia days, both included). Admins: rent, renewals and every
 * viewing, narrowed by `types`, `agentId` (that Agent's viewings only) and `propertyId`. Agents: their own
 * viewings, plus everyone else's requests and approved viewings of available units as anonymous time slots.
 */
export async function calendar(deps: CalendarDeps, viewer: Viewer, q: CalendarQuery) {
  const today = businessDate(deps.clock.now());
  const wants = (t: EventType) => !q.types || q.types.includes(t);
  if (viewer.role !== "admin") {
    const [mine, slots] = await Promise.all([
      wants("viewing") ? viewingsBetween(deps.db, viewer, q, { propertyId: q.propertyId }) : [],
      wants("viewing") ? othersSlotsBetween(deps.db, viewer.id, q, { propertyId: q.propertyId }) : [],
    ]);
    return { viewings: mine, slots };
  }
  // An Agent filter narrows to that Agent's viewings: rent and renewals aren't an Agent's (CR-006).
  const agentOnly = !!q.agentId;
  const [rent, renewals, viewings] = await Promise.all([
    wants("rent") && !agentOnly ? rentEvents(deps.db, q, today) : [],
    wants("renewal") && !agentOnly ? renewalEvents(deps.db, q) : [],
    wants("viewing")
      ? viewingsBetween(deps.db, viewer, q, { agentId: q.agentId, propertyId: q.propertyId })
      : [],
  ]);
  return { rent, renewals, viewings };
}
