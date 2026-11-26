import {
  type RentReminderKind,
  addDays,
  businessDate,
  remindersStopFrom,
  rentReminderKind,
} from "@unitkeeper/shared";
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "../../db/client.ts";
import {
  dailyRuns,
  notificationDeliveries,
  notifications,
  properties,
  rentPeriods,
  tenancies,
  units,
  users,
} from "../../db/schema/index.ts";
import type { Clock } from "../../lib/clock.ts";
import { newId } from "../../lib/security.ts";
import type { Mailer } from "../../mail/mailer.ts";
import { rentReminderMail } from "../../mail/templates.ts";
import { activeAdmins, notify } from "../notifications/service.ts";
import { LEAD_DAYS, paidByPeriod, withState } from "../payments/service.ts";

// US-22 Rent reminders (FR-NOT-001 to -004, -008, -009, -012, -013; BR-02/03). The worker runs dailyRun() at
// 09:00 Malaysia time, and on start-up if that has passed and today's run hasn't finished; sendPendingEmails()
// every 15 minutes picks up retries.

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

/**
 * FR-NOT-002/003/004: today's rent reminders, in the app for every active Admin, with an email to send for each
 * new one. One per month, kind, Admin and day (FR-NOT-013): running it again the same day adds nothing. Also
 * used when a tenancy is entered, so a month already past its early-reminder day shows at once (FR-NOT-003).
 */
export async function sendRentReminders(
  deps: { db: Db; clock: Clock },
  today: string = businessDate(deps.clock.now()),
  scope: ReminderScope = {},
) {
  const months = await deps.db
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
        // Due within the lead time, or already past due: the only months a reminder can be for today.
        lte(rentPeriods.dueDate, addDays(today, LEAD_DAYS)),
        scope.tenancyIds ? inArray(tenancies.id, scope.tenancyIds) : undefined,
      ),
    );
  const ids = months.map((m) => m.id);
  const [paid, early] = await Promise.all([
    paidByPeriod(deps.db, ids),
    ids.length === 0
      ? Promise.resolve(new Set<string>())
      : deps.db
          .selectDistinct({ id: notifications.subjectId })
          .from(notifications)
          .where(and(eq(notifications.kind, "rent_d7"), inArray(notifications.subjectId, ids)))
          .then((rows) => new Set(rows.map((r) => r.id ?? ""))),
  ]);
  const admins = scope.adminIds ?? (await activeAdmins(deps.db));
  let notified = 0;
  for (const m of months) {
    const state = withState(m, paid.get(m.id) ?? 0, today);
    const kind = rentReminderKind({ dueDate: m.dueDate, status: state.status }, today, {
      leadDays: LEAD_DAYS,
      earlyReminderSent: early.has(m.id),
      stopFrom: m.endDate ? remindersStopFrom({ endDate: m.endDate, moveOutDate: m.moveOutDate }) : null,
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
        amountSen: state.remainingSen,
        dueDate: m.dueDate,
        daysOverdue: state.daysOverdue,
      },
      link: `/tenancies/${m.tenancyId}`,
    });
    if (created.length > 0) {
      await deps.db
        .insert(notificationDeliveries)
        .values(created.map((n) => ({ id: newId(), notificationId: n.id, channel: "email" as const })))
        .onConflictDoNothing();
    }
    notified += created.length;
  }
  return { months: months.length, notified };
}

/**
 * FR-NOT-008/012: sends the emails still to go, each in its Admin's language. One sender at a time per email (it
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
      const p = d.params as {
        propertyName: string;
        unitNumber: string;
        amountSen: number;
        dueDate: string;
        daysOverdue: number;
      };
      await deps.mailer.send(
        rentReminderMail({
          to: d.email,
          lang: d.language,
          kind: d.kind as RentReminderKind,
          params: p,
          link: `${deps.appUrl}${d.link ?? ""}`,
        }),
      );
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
 * FR-NOT-001/013: the daily run. It completes once a Malaysian day: a run that finished today makes a second one
 * (a restart, a catch-up) do nothing; one that stopped half-way is simply run again, and the one-per-day rules
 * on notifications and deliveries keep it from repeating anything.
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
  const emails = await sendPendingEmails(deps);
  const stats = { ...reminders, ...emails };
  await deps.db
    .update(dailyRuns)
    .set({ finishedAt: deps.clock.now(), stats })
    .where(eq(dailyRuns.runDate, today));
  return { today, skipped: false as const, ...stats };
}

/** FR-NOT-001: the run time (Settings later, US-34). After it, a worker starting up catches the run up. */
export const RUN_TIME = "09:00";
export const pastRunTime = (now: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now) >= RUN_TIME;

/** FR-NOT-012: how many emails gave up after 3 tries, for the Admins' "delivery problem" notice. */
export async function deliveryProblems(db: Pick<Db, "select">) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.status, "failed"));
  return row?.n ?? 0;
}
