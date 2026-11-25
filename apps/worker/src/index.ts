import { createDb, createPool, loadEnv, systemClock, updateOccupancy } from "@unitkeeper/api/jobs";
import { PgBoss } from "pg-boss";

/**
 * The background worker (architecture §6): scheduled jobs run here, apart from the API, so users never wait
 * for them. pg-boss keeps the schedule and the job queue in PostgreSQL itself.
 *
 * Jobs so far:
 * - `unit-status-nightly` at 00:00 Malaysia time (FR-PROP-004): units whose renter has moved out become Vacant (or
 *   Occupied, if someone else already lives there); units whose tenancy has started become Occupied.
 *   It also runs once at start-up, so a night the server was off is caught up. Running it twice is harmless.
 * The 09:00 reminder run and the digest join in Sprint 4.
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
const boss = new PgBoss({ connectionString: ownerUrl, schema: "pgboss" });
boss.on("error", (err) => console.error("pg-boss:", err));

const NIGHTLY = "unit-status-nightly";

async function runNightly(why: string) {
  const { today, settled, occupied, failed } = await updateOccupancy(deps);
  console.log(
    `${NIGHTLY} (${why}) for ${today}: ${settled} move-out(s) settled, ${occupied} unit(s) now Occupied.`,
  );
  // One unit's problem doesn't stop the others; the next run tries it again.
  for (const f of failed) console.error(`${NIGHTLY}: unit ${f.unitId} not updated: ${f.error}`);
}

await boss.start();
await boss.createQueue(NIGHTLY);
await boss.schedule(NIGHTLY, "0 0 * * *", null, { tz: "Asia/Kuala_Lumpur" });
await boss.work(NIGHTLY, async () => {
  await runNightly("scheduled");
});
// A failed catch-up (the database not ready yet) is logged; the worker still runs, and midnight tries again.
await runNightly("start-up catch-up").catch((err: unknown) =>
  console.error(`${NIGHTLY} start-up catch-up:`, err),
);
console.log("UnitKeeper worker running. Next nightly run: 00:00 Malaysia time.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void boss
      .stop({ graceful: true })
      .then(() => pool.end())
      .then(() => process.exit(0));
  });
}
