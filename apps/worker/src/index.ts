import {
  createDb,
  createPool,
  expireRequests,
  loadEnv,
  mailerFromEnv,
  runIfDue,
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
 * - `daily-reminders` every minute (US-22/23/24, FR-NOT-001 to -013): from the run time in Settings (US-34, 09:00
 *   Malaysia time unless changed), today's run: rent and renewal reminders in the app for every Admin, then each
 *   Admin's digest by email. It completes once a day, so restarts never send twice; it also runs at start-up, so a
 *   morning the server was off is caught up, and a changed run time applies from the next day's run. Each minute it
 *   also expires viewing requests nobody decided by their start time (FR-VIEW-016).
 * - `email-retry` every 15 minutes: emails still to go (a failed try, or a reminder made when a tenancy was entered),
 *   up to 3 tries each (FR-NOT-012).
 */
loadEnv();
const databaseUrl = process.env.DATABASE_URL;
// pg-boss creates and upgrades its own tables (schema "pgboss"), which the app role uk_app may not do, so the
// scheduler connects as the schema owner, like the migrations. The jobs' own queries use uk_app.
const ownerUrl = process.env.DATABASE_URL_OWNER;
if (!databaseUrl || !ownerUrl) {
  console.error("DATABASE_URL and DATABASE_URL_OWNER must be set (see .env.example).");
  process.exit(1);
}

const pool = createPool(databaseUrl);
const db = createDb(pool);
const deps = { db, clock: systemClock };
const mailer = mailerFromEnv();
if (!mailer) {
  console.error("SMTP_HOST must be set for reminder emails (see .env.example).");
  process.exit(1);
}
// The web app's address, for the link in every email: without it the links would point nowhere.
const appUrl = process.env.APP_URL;
if (!appUrl) {
  console.error("APP_URL must be set: the link in reminder emails (see .env.example).");
  process.exit(1);
}
const mailDeps = { ...deps, mailer, appUrl };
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
  // FR-VIEW-016: viewing requests nobody decided by their start time expire, and their Agent is told.
  const expired = await expireRequests(mailDeps);
  if (expired > 0) console.log(`${REMINDERS} (${why}): ${expired} viewing request(s) expired.`);
  const result = await runIfDue(mailDeps);
  // Before the run time, or already done today: nothing to say (this runs every minute).
  if (!result || result.skipped) return;
  console.log(
    `${REMINDERS} (${why}) for ${result.today}: ${result.notified} rent and ${result.renewals} renewal ` +
      `reminder(s) to Admins, ${result.viewingsToday} viewing-day reminder(s), ${result.digests} digest(s), ${result.sent} email(s) sent, ` +
      `${result.failed} gave up after 3 tries.`,
  );
}

await boss.start();
await boss.createQueue(NIGHTLY);
await boss.schedule(NIGHTLY, "0 0 * * *", null, { tz: "Asia/Kuala_Lumpur" });
await boss.work(NIGHTLY, async () => {
  await runNightly("scheduled");
});
await boss.createQueue(REMINDERS);
await boss.schedule(REMINDERS, "* * * * *", null, { tz: "Asia/Kuala_Lumpur" });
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
// FR-NOT-013: the server was off at the run time and starts later the same day: today's run goes now, once.
await runReminders("start-up catch-up").catch((err: unknown) =>
  console.error(`${REMINDERS} start-up catch-up:`, err),
);
console.log(
  "UnitKeeper worker running. Unit status at 00:00; reminders and digest at the run time in Settings.",
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void boss
      .stop({ graceful: true })
      .then(() => pool.end())
      .then(() => process.exit(0));
  });
}
