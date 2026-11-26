import {
  createDb,
  createPool,
  dailyRun,
  loadEnv,
  mailerFromEnv,
  pastRunTime,
  sendPendingEmails,
  systemClock,
  updateOccupancy,
} from "@unitkeeper/api/jobs";
import { PgBoss } from "pg-boss";

/**
 * The background worker (architecture §6): scheduled jobs run here, apart from the API, so users never wait
 * for them. pg-boss keeps the schedule and the job queue in PostgreSQL itself.
 *
 * Jobs so far:
 * - `unit-status-nightly` at 00:00 Malaysia time (FR-PROP-004): units whose renter has moved out become Vacant (or
 *   Occupied, if someone else already lives there); units whose tenancy has started become Occupied.
 *   It also runs once at start-up, so a night the server was off is caught up. Running it twice is harmless.
 * - `daily-reminders` at 09:00 Malaysia time (US-22, FR-NOT-001 to -013): today's rent reminders, in the app for every
 *   Admin and by email. On start-up, if 09:00 has passed and today's run hasn't finished, it runs then (a morning
 *   the server was off); it completes once a day, so restarts never send twice.
 * - `email-retry` every 15 minutes: emails still to go (a failed try, or a reminder made when a tenancy was entered),
 *   up to 3 tries each (FR-NOT-012).
 * The digest joins with US-23.
 */
loadEnv();
const appUrl = process.env.DATABASE_URL;
// pg-boss creates and upgrades its own tables (schema "pgboss"), which the app role uk_app may not do, so the
// scheduler connects as the schema owner, like the migrations. The jobs' own queries use uk_app.
const ownerUrl = process.env.DATABASE_URL_OWNER;
if (!appUrl || !ownerUrl) {
  console.error("DATABASE_URL and DATABASE_URL_OWNER must be set (see .env.example).");
  process.exit(1);
}

const pool = createPool(appUrl);
const db = createDb(pool);
const deps = { db, clock: systemClock };
const mailer = mailerFromEnv();
if (!mailer) {
  console.error("SMTP_HOST must be set for reminder emails (see .env.example).");
  process.exit(1);
}
const mailDeps = { ...deps, mailer, appUrl: process.env.APP_URL ?? "http://127.0.0.1:5173" };
const boss = new PgBoss({ connectionString: ownerUrl, schema: "pgboss" });
boss.on("error", (err) => console.error("pg-boss:", err));

const NIGHTLY = "unit-status-nightly";
const REMINDERS = "daily-reminders";
const RETRY = "email-retry";

async function runNightly(why: string) {
  const { today, settled, occupied, failed } = await updateOccupancy(deps);
  console.log(
    `${NIGHTLY} (${why}) for ${today}: ${settled} move-out(s) settled, ${occupied} unit(s) now Occupied.`,
  );
  // One unit's problem doesn't stop the others; the next run tries it again.
  for (const f of failed) console.error(`${NIGHTLY}: unit ${f.unitId} not updated: ${f.error}`);
}

async function runReminders(why: string) {
  const result = await dailyRun(mailDeps);
  if (result.skipped) {
    console.log(`${REMINDERS} (${why}) for ${result.today}: already done today.`);
    return;
  }
  console.log(
    `${REMINDERS} (${why}) for ${result.today}: ${result.notified} reminder(s) to Admins, ` +
      `${result.sent} email(s) sent, ${result.failed} gave up after 3 tries.`,
  );
}

await boss.start();
await boss.createQueue(NIGHTLY);
await boss.schedule(NIGHTLY, "0 0 * * *", null, { tz: "Asia/Kuala_Lumpur" });
await boss.work(NIGHTLY, async () => {
  await runNightly("scheduled");
});
await boss.createQueue(REMINDERS);
await boss.schedule(REMINDERS, "0 9 * * *", null, { tz: "Asia/Kuala_Lumpur" });
await boss.work(REMINDERS, async () => {
  await runReminders("scheduled");
});
await boss.createQueue(RETRY);
await boss.schedule(RETRY, "*/15 * * * *", null, { tz: "Asia/Kuala_Lumpur" });
await boss.work(RETRY, async () => {
  const { sent, failed } = await sendPendingEmails(mailDeps);
  if (sent || failed) console.log(`${RETRY}: ${sent} email(s) sent, ${failed} gave up after 3 tries.`);
});
// A failed catch-up (the database not ready yet) is logged; the worker still runs, and the schedule tries again.
await runNightly("start-up catch-up").catch((err: unknown) =>
  console.error(`${NIGHTLY} start-up catch-up:`, err),
);
// FR-NOT-013: the server was off at 09:00 and starts later the same day: today's reminders go now, once.
if (pastRunTime(new Date())) {
  await runReminders("start-up catch-up").catch((err: unknown) =>
    console.error(`${REMINDERS} start-up catch-up:`, err),
  );
}
console.log(
  "UnitKeeper worker running. Next runs: 00:00 (unit status) and 09:00 (reminders), Malaysia time.",
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void boss
      .stop({ graceful: true })
      .then(() => pool.end())
      .then(() => process.exit(0));
  });
}
