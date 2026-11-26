import {
  DEFAULT_SETTINGS,
  viewingStart,
  addDays,
  businessDate,
  remindersStopFrom,
  rentReminderKind,
} from "@unitkeeper/shared";
import { and, asc, between, eq, inArray, isNull, lte, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "../../db/client.ts";
import {
  dailyRuns,
  notificationDeliveries,
  notifications,
  properties,
  rentPeriods,
  renters,
  tenancies,
  units,
  users,
} from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { newId } from "../../lib/security.ts";
import type { Mailer } from "../../mail/mailer.ts";
import {
  type DigestParams,
  VIEWING_KINDS,
  type ViewingKind,
  type ViewingParams,
  digestMail,
  viewingMail,
} from "../../mail/templates.ts";
import { activeAdmins, notify } from "../notifications/service.ts";
import { paidByPeriod, withState } from "../payments/service.ts";
import { getSettings } from "../settings/service.ts";
import { type ViewingView, remindTodaysViewings, viewingsNeedingAttention } from "../viewings/service.ts";

// The daily run: US-22 rent reminders (FR-NOT-001 to -004, -008, -009, -012, -013; BR-02/03), US-24 renewal
// reminders (FR-NOT-006) and US-23 the Admins' digest (FR-NOT-005), at the run time in Settings (US-34). Each
// reminder is one in-app notification per Admin; email goes once a morning, as the digest (CR-010). The worker
// calls runIfDue() every minute; sendPendingEmails() every 15 minutes picks up retries.

/** FR-NOT-012: an email is tried this many times, then marked failed (a delivery problem for Admins). */
export const MAX_ATTEMPTS = 3;

/**
 * Narrows a run to some tenancies and Admins. The app never uses it: tests do, because the test database is
 * shared by test files running at the same time, and a run over all of it would notify their Admins too.
 */
export interface ReminderScope {
  tenancyIds?: string[];
  adminIds?: string[];
}

type Deps = { db: Db; clock: Clock };

/**
 * The open rent months of live tenancies due by `until` (or already past due): the only ones a reminder, the
 * digest or Home can be about. Each with its status, what is still owed, and BR-03's first day without reminders.
 * `renterName` is for Home only (Admins, in the app): never in a notification or an email (FR-NOT-009).
 */
async function openMonths(db: Db, today: string, until: string, scope: ReminderScope) {
  const months = await db
    .select({
      id: rentPeriods.id,
      dueDate: rentPeriods.dueDate,
      amountSen: rentPeriods.amountSen,
      isMigrated: rentPeriods.isMigrated,
      cancelledAt: rentPeriods.cancelledAt,
      tenancyId: tenancies.id,
      endDate: tenancies.endDate,
      moveOutDate: tenancies.moveOutDate,
      unitNumber: units.unitNumber,
      propertyName: properties.name,
      renterName: renters.fullName,
    })
    .from(rentPeriods)
    .innerJoin(tenancies, eq(tenancies.id, rentPeriods.tenancyId))
    .innerJoin(units, eq(units.id, tenancies.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .innerJoin(renters, eq(renters.id, tenancies.renterId))
    .where(
      and(
        isNull(tenancies.deletedAt),
        isNull(rentPeriods.cancelledAt),
        eq(rentPeriods.isMigrated, false),
        lte(rentPeriods.dueDate, until),
        scope.tenancyIds ? inArray(tenancies.id, scope.tenancyIds) : undefined,
      ),
    );
  const paid = await paidByPeriod(
    db,
    months.map((m) => m.id),
  );
  return months.map((m) => ({
    ...m,
    state: withState(m, paid.get(m.id) ?? 0, today),
    stopFrom: m.endDate ? remindersStopFrom({ endDate: m.endDate, moveOutDate: m.moveOutDate }) : null,
  }));
}

/**
 * FR-NOT-002/003/004: today's rent reminders, in the app for every active Admin (by email in the digest, CR-010).
 * One per month, kind, Admin and day (FR-NOT-013): running it again the same day adds nothing. Also used when a
 * tenancy is entered, so a month already past its early-reminder day shows at once (FR-NOT-003).
 */
export async function sendRentReminders(
  deps: Deps,
  today: string = businessDate(deps.clock.now()),
  scope: ReminderScope = {},
) {
  const { rentLeadDays } = await getSettings(deps.db);
  const months = await openMonths(deps.db, today, addDays(today, rentLeadDays), scope);
  const ids = months.map((m) => m.id);
  const early =
    ids.length === 0
      ? new Set<string>()
      : await deps.db
          .selectDistinct({ id: notifications.subjectId })
          .from(notifications)
          .where(and(eq(notifications.kind, "rent_d7"), inArray(notifications.subjectId, ids)))
          .then((rows) => new Set(rows.map((r) => r.id ?? "")));
  const admins = scope.adminIds ?? (await activeAdmins(deps.db));
  let notified = 0;
  for (const m of months) {
    const kind = rentReminderKind({ dueDate: m.dueDate, status: m.state.status }, today, {
      leadDays: rentLeadDays,
      earlyReminderSent: early.has(m.id),
      stopFrom: m.stopFrom,
    });
    if (!kind) continue;
    const created = await notify(deps.db, admins, {
      kind,
      subjectId: m.id,
      forDate: today,
      // FR-NOT-009: no renter details, only what the message needs.
      params: {
        propertyName: m.propertyName,
        unitNumber: m.unitNumber,
        amountSen: m.state.remainingSen,
        dueDate: m.dueDate,
        daysOverdue: m.state.daysOverdue,
      },
      link: `/tenancies/${m.tenancyId}`,
    });
    notified += created.length;
  }
  return { months: months.length, notified };
}

/**
 * Live tenancies nobody has closed (no move-out date) or renewed, ending between `from` and `to`: those coming up
 * for renewal (FR-NOT-006), or already past their end (FR-TEN-007, "ended, not closed"). `renterName` as in
 * openMonths: for Home only.
 */
export async function unsettledTenancies(db: Db, from: string, to: string, scope: ReminderScope) {
  const renewal = alias(tenancies, "renewal");
  const rows = await db
    .select({
      id: tenancies.id,
      endDate: tenancies.endDate,
      unitNumber: units.unitNumber,
      propertyName: properties.name,
      renterName: renters.fullName,
      unitId: units.id,
      propertyId: units.propertyId,
    })
    .from(tenancies)
    .innerJoin(units, eq(units.id, tenancies.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .innerJoin(renters, eq(renters.id, tenancies.renterId))
    .where(
      and(
        isNull(tenancies.deletedAt),
        isNull(tenancies.moveOutDate),
        between(tenancies.endDate, from, to),
        notExists(
          db
            .select({ one: sql`1` })
            .from(renewal)
            .where(and(eq(renewal.renewedFromId, tenancies.id), isNull(renewal.deletedAt))),
        ),
        scope.tenancyIds ? inArray(tenancies.id, scope.tenancyIds) : undefined,
      ),
    )
    .orderBy(asc(tenancies.endDate), asc(units.unitNumber));
  return rows.map((r) => ({ ...r, endDate: r.endDate ?? "" }));
}

/**
 * US-24 (FR-NOT-006): a renewal reminder for every active Admin, once per tenancy, from `renewalLeadDays` before
 * its end date (a tenancy entered later than that gets it on the next run). None once it has been renewed or
 * closed, nor after its end date.
 */
export async function sendRenewalReminders(
  deps: Deps,
  today: string = businessDate(deps.clock.now()),
  scope: ReminderScope = {},
) {
  const { renewalLeadDays } = await getSettings(deps.db);
  const ending = await unsettledTenancies(deps.db, today, addDays(today, renewalLeadDays), scope);
  const ids = ending.map((t) => t.id);
  const sent =
    ids.length === 0
      ? new Set<string>()
      : await deps.db
          .selectDistinct({ id: notifications.subjectId })
          .from(notifications)
          .where(and(eq(notifications.kind, "renewal"), inArray(notifications.subjectId, ids)))
          .then((rows) => new Set(rows.map((r) => r.id ?? "")));
  const admins = scope.adminIds ?? (await activeAdmins(deps.db));
  let notified = 0;
  for (const t of ending) {
    if (sent.has(t.id)) continue;
    const created = await notify(deps.db, admins, {
      kind: "renewal",
      subjectId: t.id,
      forDate: today,
      params: { propertyName: t.propertyName, unitNumber: t.unitNumber, endDate: t.endDate },
      link: `/tenancies/${t.id}`,
    });
    notified += created.length;
  }
  return { renewals: notified };
}

/**
 * Rent still owed today: every unpaid month due by the end of the rent lead time, oldest first. Unlike the daily
 * reminders (BR-03), months of a tenancy that has ended or whose renter moved out stay here while unpaid: that
 * money is still owed (owner's decision, 2026-11-26). Used by the digest and by Home, so the two always agree.
 */
export async function owedRent(db: Db, today: string, scope: ReminderScope = {}) {
  const { rentLeadDays } = await getSettings(db);
  const months = await openMonths(db, today, addDays(today, rentLeadDays), scope);
  return months
    .filter((m) => m.state.status !== "paid" && m.state.status !== "cancelled" && m.state.remainingSen > 0)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.unitNumber.localeCompare(b.unitNumber));
}

/** How many of each list the digest shows; the rest are only counted ("and 4 more"). */
export const DIGEST_LIST_LIMIT = 20;

/**
 * US-23 (FR-NOT-005): what needs attention today, for the digest. Rent due within the rent lead time (today
 * included), rent overdue (owedRent: including a past tenancy's), tenancies ending within the renewal lead time,
 * and tenancies past their end that nobody closed. Viewings join in Sprint 5. Only property, unit, amount and
 * dates (FR-NOT-009): never the renter's name.
 */
export async function digestFor(
  db: Db,
  today: string,
  scope: ReminderScope = {},
  // Requests that have already started are left out (the worker expires them); the run passes its time.
  now: Date = viewingStart(today, "00:00"),
): Promise<DigestParams> {
  const { renewalLeadDays } = await getSettings(db);
  const owed = await owedRent(db, today, scope);
  const renewals = await unsettledTenancies(db, today, addDays(today, renewalLeadDays), scope);
  const ended = await unsettledTenancies(db, "1900-01-01", addDays(today, -1), scope);
  const rent = (m: (typeof owed)[number]) => ({
    propertyName: m.propertyName,
    unitNumber: m.unitNumber,
    amountSen: m.state.remainingSen,
    date: m.dueDate,
    days: m.state.daysOverdue,
  });
  const tenancy = (t: (typeof renewals)[number]) => ({
    propertyName: t.propertyName,
    unitNumber: t.unitNumber,
    date: t.endDate,
  });
  // US-38: requests waiting and today's viewings. Not when narrowed to some tenancies (tests only): viewings
  // aren't tenancies, and the narrowed digest is about rent.
  const viewing = (v: ViewingView, who: string) => ({
    propertyName: v.propertyName,
    unitNumber: v.unitNumber,
    date: v.startsAt,
    who,
  });
  const visits = scope.tenancyIds ? { requests: [], today: [] } : await viewingsNeedingAttention(db, now);
  const requests = visits.requests.map((v) => viewing(v, v.assigned.name));
  const viewingsToday = visits.today.map((v) => viewing(v, v.attending.name));
  const due = owed.filter((m) => m.dueDate >= today).map(rent);
  const overdue = owed.filter((m) => m.dueDate < today).map(rent);
  return {
    counts: {
      due: due.length,
      overdue: overdue.length,
      renewals: renewals.length,
      ended: ended.length,
      requests: requests.length,
      viewings: viewingsToday.length,
    },
    requests: requests.slice(0, DIGEST_LIST_LIMIT),
    viewings: viewingsToday.slice(0, DIGEST_LIST_LIMIT),
    due: due.slice(0, DIGEST_LIST_LIMIT),
    overdue: overdue.slice(0, DIGEST_LIST_LIMIT),
    renewals: renewals.slice(0, DIGEST_LIST_LIMIT).map(tenancy),
    ended: ended.slice(0, DIGEST_LIST_LIMIT).map(tenancy),
  };
}

/**
 * US-23 (FR-NOT-005, CR-010): one digest a day for each active Admin, in the app and by email (in their language
 * when sent). Nothing to report: nothing sent. One per Admin and day (FR-NOT-013).
 */
export async function sendDigests(
  deps: Deps,
  today: string = businessDate(deps.clock.now()),
  scope: ReminderScope = {},
) {
  const now = deps.clock.now();
  const digest = await digestFor(deps.db, today, scope, businessDate(now) === today ? now : undefined);
  if (Object.values(digest.counts).every((n) => n === 0)) return { digests: 0 };
  const admins = scope.adminIds ?? (await activeAdmins(deps.db));
  const created = await notify(deps.db, admins, {
    kind: "digest",
    subjectId: null,
    forDate: today,
    params: { ...digest },
    link: "/",
  });
  if (created.length > 0) {
    await deps.db
      .insert(notificationDeliveries)
      .values(created.map((n) => ({ id: newId(), notificationId: n.id, channel: "email" as const })))
      .onConflictDoNothing();
  }
  return { digests: created.length };
}

/**
 * FR-NOT-008/012: sends the emails still to go (the digests), each in its Admin's language. One sender at a time per email (it
 * is claimed first, so the retry job and the daily run never both send it). A failure is retried by the next
 * call, up to 3 tries, then marked failed: the in-app notification is there regardless.
 */
export async function sendPendingEmails(
  deps: { db: Db; clock: Clock; mailer: Mailer; appUrl: string },
  scope: Pick<ReminderScope, "adminIds"> = {},
) {
  const pending = await deps.db
    .select({
      id: notificationDeliveries.id,
      attempts: notificationDeliveries.attempts,
      kind: notifications.kind,
      params: notifications.params,
      link: notifications.link,
      email: users.email,
      language: users.language,
    })
    .from(notificationDeliveries)
    .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
    .innerJoin(users, eq(users.id, notifications.userId))
    .where(
      and(
        eq(notificationDeliveries.channel, "email"),
        eq(notificationDeliveries.status, "pending"),
        sql`${notificationDeliveries.attempts} < ${MAX_ATTEMPTS}`,
        // Someone deactivated since gets no more email.
        eq(users.status, "active"),
        scope.adminIds ? inArray(users.id, scope.adminIds) : undefined,
      ),
    )
    // Oldest first: a backlog (a long mail outage) is worked through in order, 500 at a time.
    .orderBy(asc(notifications.createdAt), asc(notificationDeliveries.id))
    .limit(500);
  let sent = 0;
  let failed = 0;
  for (const d of pending) {
    // Claimed: only the caller that moves attempts from n to n+1 sends this email.
    const [claimed] = await deps.db
      .update(notificationDeliveries)
      .set({ attempts: d.attempts + 1 })
      .where(
        and(
          eq(notificationDeliveries.id, d.id),
          eq(notificationDeliveries.status, "pending"),
          eq(notificationDeliveries.attempts, d.attempts),
        ),
      )
      .returning({ attempts: notificationDeliveries.attempts });
    if (!claimed) continue;
    try {
      // The digest (CR-010) and the viewing notifications (FR-NOT-007) go by email; anything else is a mistake,
      // tried and then marked failed.
      const link = `${deps.appUrl}${d.link ?? "/"}`;
      if (d.kind === "digest") {
        await deps.mailer.send(
          digestMail({ to: d.email, lang: d.language, params: d.params as unknown as DigestParams, link }),
        );
      } else if ((VIEWING_KINDS as readonly string[]).includes(d.kind)) {
        await deps.mailer.send(
          viewingMail({
            to: d.email,
            lang: d.language,
            kind: d.kind as ViewingKind,
            params: d.params as unknown as ViewingParams,
            link,
          }),
        );
      } else {
        throw new Error(`No email for notifications of kind ${d.kind}`);
      }
      await deps.db
        .update(notificationDeliveries)
        .set({ status: "sent", sentAt: deps.clock.now(), lastError: null })
        .where(eq(notificationDeliveries.id, d.id));
      sent++;
    } catch (err) {
      const last = claimed.attempts >= MAX_ATTEMPTS;
      await deps.db
        .update(notificationDeliveries)
        .set({
          status: last ? "failed" : "pending",
          lastError: (err instanceof Error ? err.message : String(err)).slice(0, 500),
        })
        .where(eq(notificationDeliveries.id, d.id));
      if (last) failed++;
    }
  }
  return { sent, failed };
}

/**
 * FR-NOT-001/013: the daily run: rent reminders, renewal reminders, then the digest and its email. It completes
 * once a Malaysian day: a run that finished today makes a second one (a restart, a catch-up) do nothing; one that
 * stopped half-way is simply run again, and the one-per-day rules on notifications and deliveries keep it from
 * repeating anything.
 */
export async function dailyRun(deps: { db: Db; clock: Clock; mailer: Mailer; appUrl: string }) {
  const today = businessDate(deps.clock.now());
  const [done] = await deps.db
    .select({ finishedAt: dailyRuns.finishedAt })
    .from(dailyRuns)
    .where(eq(dailyRuns.runDate, today));
  if (done?.finishedAt) return { today, skipped: true as const };
  await deps.db.insert(dailyRuns).values({ runDate: today }).onConflictDoNothing();
  const reminders = await sendRentReminders(deps, today);
  const renewals = await sendRenewalReminders(deps, today);
  // FR-NOT-007: everyone with an approved viewing today hears about it at the run time.
  const viewingsToday = await remindTodaysViewings(deps.db, today);
  const digests = await sendDigests(deps, today);
  const emails = await sendPendingEmails(deps);
  const stats = { ...reminders, ...renewals, viewingsToday, ...digests, ...emails };
  await deps.db
    .update(dailyRuns)
    .set({ finishedAt: deps.clock.now(), stats })
    .where(eq(dailyRuns.runDate, today));
  return { today, skipped: false as const, ...stats };
}

/** FR-NOT-001: whether it is `runTime` or later in Malaysia now. */
export const pastRunTime = (now: Date, runTime = DEFAULT_SETTINGS.runTime) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now) >= runTime;

/**
 * FR-NOT-001/013, FR-SET-002: the worker calls this every minute and at start-up. From the run time in Settings
 * on, today's run happens (once: dailyRun completes once a day), so a changed time applies from the next run and
 * a morning the server was off is caught up when it starts.
 */
export async function runIfDue(deps: { db: Db; clock: Clock; mailer: Mailer; appUrl: string }) {
  const { runTime } = await getSettings(deps.db);
  if (!pastRunTime(deps.clock.now(), runTime)) return null;
  return dailyRun(deps);
}

/**
 * FR-NOT-012: how many emails gave up after 3 tries, for the Admins' "delivery problem" notice. A failure stops
 * counting once a later email to the same person has gone through: their mail works again, so the notice goes
 * away instead of staying for ever.
 */
export async function deliveryProblems(db: Pick<Db, "select">) {
  const later = alias(notificationDeliveries, "later");
  const laterNote = alias(notifications, "later_note");
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notificationDeliveries)
    .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
    .where(
      and(
        eq(notificationDeliveries.status, "failed"),
        notExists(
          db
            .select({ one: sql`1` })
            .from(later)
            .innerJoin(laterNote, eq(laterNote.id, later.notificationId))
            .where(
              and(
                eq(later.status, "sent"),
                eq(laterNote.userId, notifications.userId),
                sql`${laterNote.createdAt} > ${notifications.createdAt}`,
              ),
            ),
        ),
      ),
    );
  return row?.n ?? 0;
}
