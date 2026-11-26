import { type UnitStatus, addDays, businessDate } from "@unitkeeper/shared";
import { count, inArray, isNull, and } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import { units } from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { type ReminderScope, deliveryProblems, owedRent, unsettledTenancies } from "../reminders/run.ts";
import { listViewings, needingReassignment, viewingsNeedingAttention } from "../viewings/service.ts";

// US-33 Home (FR-DASH-001/002, FR-TEN-007): what needs the user today. Admins: rent owed or due soon, tenancies
// that ended without being closed, units by status and email delivery problems. Agents (CR-006): how many units
// are available and their own viewings, and nothing about renters or rent. Viewing requests and today's viewings
// head the Admin's Home (US-38).

export interface HomeDeps {
  db: Db;
  clock: Clock;
}

/** How many rows of each list Home shows; the rest are counted ("and 4 more"). */
export const HOME_LIST_LIMIT = 10;

async function unitCounts(db: Db, statuses?: readonly UnitStatus[]) {
  const rows = await db
    .select({ status: units.status, n: count() })
    .from(units)
    .where(and(isNull(units.deletedAt), statuses ? inArray(units.status, [...statuses]) : undefined))
    .groupBy(units.status);
  const counts: Record<UnitStatus, number> = {
    occupied: 0,
    vacant: 0,
    notice_given: 0,
    reserved: 0,
    unavailable: 0,
  };
  for (const r of rows) counts[r.status] = r.n;
  return counts;
}

/**
 * FR-DASH-002: the Admin's Home. Rent: every unpaid month due by the end of the rent lead time, oldest first
 * (the same list the digest uses, arrears of past tenancies included). Ended: tenancies past their end date with
 * no move-out recorded and no renewal (FR-TEN-007).
 */
export async function adminHome(deps: HomeDeps, scope: ReminderScope = {}) {
  const today = businessDate(deps.clock.now());
  const [owed, ended, counts, problems, visits, reassign] = await Promise.all([
    owedRent(deps.db, today, scope),
    unsettledTenancies(deps.db, "1900-01-01", addDays(today, -1), scope),
    unitCounts(deps.db),
    deliveryProblems(deps.db),
    // US-38: requests waiting for a decision come first on Home; then today's approved viewings.
    viewingsNeedingAttention(deps.db, deps.clock.now()),
    // FR-AUTH-011: approved viewings whose Agent was deactivated, for an Admin to hand to someone else.
    needingReassignment(deps.db, deps.clock.now()),
  ]);
  return {
    today,
    viewingRequests: visits.requests,
    viewingsToday: visits.today,
    viewingsToReassign: reassign,
    rent: {
      total: owed.length,
      items: owed.slice(0, HOME_LIST_LIMIT).map((m) => ({
        tenancyId: m.tenancyId,
        unitNumber: m.unitNumber,
        propertyName: m.propertyName,
        renterName: m.renterName,
        amountSen: m.state.remainingSen,
        dueDate: m.dueDate,
        daysOverdue: m.state.daysOverdue,
      })),
    },
    ended: {
      total: ended.length,
      items: ended.slice(0, HOME_LIST_LIMIT).map((t) => ({
        tenancyId: t.id,
        unitNumber: t.unitNumber,
        propertyName: t.propertyName,
        renterName: t.renterName,
        endDate: t.endDate,
      })),
    },
    units: counts,
    deliveryProblems: problems,
  };
}

/**
 * FR-DASH-001 (CR-006): the Agent's Home. Only what Agents may see: their own upcoming viewings and requests
 * (soonest first), and how many units are available.
 */
export async function agentHome(deps: HomeDeps, agentId: string) {
  const [counts, viewings] = await Promise.all([
    unitCounts(deps.db, ["vacant", "notice_given"]),
    listViewings(deps, { id: agentId, role: "agent" }),
  ]);
  return {
    today: businessDate(deps.clock.now()),
    viewings: viewings.slice(0, HOME_LIST_LIMIT),
    available: { vacant: counts.vacant, noticeGiven: counts.notice_given },
  };
}
