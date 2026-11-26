import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { rm } from "node:fs/promises";
import { TEST_FILES_DIR } from "./files-dir.ts";

/**
 * One test run at a time per database. Runs share `unitkeeper_test` (another terminal, another Claude session's
 * checks), and some tests change everyone's rows on purpose: the last-Admin tests deactivate every Admin, which
 * signs out a second run's Admins mid-test. A run holds this PostgreSQL advisory lock from start to finish, so a
 * second run waits instead. The lock belongs to the connection: if a run is killed, it is released at once.
 */
const TEST_RUN_LOCK = 7_301_2026;

/**
 * Each run starts from empty tables. Tests leave their rows behind, and the nightly-job and reminder tests work
 * through every row in the database, so a test database kept from run to run got slower every time (95 s after a
 * few weeks, from about 30 s). Only for a database named `*_test`: CI's database is new on every run, and
 * development data is never touched. The audit log refuses TRUNCATE (migration 0003); its trigger is off only
 * inside this transaction. Runs never overlap (the lock above), so no other run loses its rows.
 */
async function emptyTestDatabase(pool: pg.Pool) {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<{ name: string }>("select current_database() as name");
    if (!rows[0]?.name.endsWith("_test")) return;
    const tables = await client.query<{ name: string }>(
      "select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname = 'public'",
    );
    if (tables.rows.length === 0) return;
    await client.query("begin");
    await client.query("alter table audit_entries disable trigger audit_entries_no_truncate");
    await client.query(`truncate ${tables.rows.map((t) => t.name).join(", ")} restart identity cascade`);
    await client.query("alter table audit_entries enable trigger audit_entries_no_truncate");
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Before any test runs: wait for any other run on this database to finish, then bring the schema up to date (no
 * manual migrate step needed). Returns the teardown that lets the next run go.
 */
export default async function setup() {
  const url = process.env.DATABASE_URL_OWNER;
  if (!url) return; // no database configured: database tests skip themselves

  const lock = new pg.Client({ connectionString: url });
  await lock.connect();
  const { rows } = await lock.query<{ got: boolean }>("select pg_try_advisory_lock($1) as got", [
    TEST_RUN_LOCK,
  ]);
  if (!rows[0]?.got) {
    console.log("Another test run is using this database; waiting for it to finish…");
    await lock.query("select pg_advisory_lock($1)", [TEST_RUN_LOCK]);
  }

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), {
      migrationsFolder: fileURLToPath(new URL("../db/migrations", import.meta.url)),
    });
    await emptyTestDatabase(pool);
  } catch (err) {
    await lock.end();
    throw err;
  } finally {
    await pool.end();
  }

  return async () => {
    // The files this run uploaded (TEST_OPTIONS.filesDir): removed, so they don't pile up run after run.
    await rm(TEST_FILES_DIR, { recursive: true, force: true });
    // Closing the connection releases the lock.
    await lock.end();
  };
}
