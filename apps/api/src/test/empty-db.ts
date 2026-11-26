import type pg from "pg";

/**
 * Empties every table, for a run of automated tests to start from nothing. Tests leave their rows behind, and the
 * nightly-job and reminder tests work through every row in the database, so a database kept from run to run got
 * slower every time (95 s after a few weeks, from about 30 s).
 *
 * Only for a database named `*_test` (the API tests) or `*_e2e` (the end-to-end tests); anything else is left
 * alone, so development data is never touched. The audit log refuses TRUNCATE (migration 0003); its trigger is off
 * only inside this transaction. Callers make sure no other run is using the database at the time.
 */
export async function emptyTestDatabase(pool: pg.Pool) {
  const client = await pool.connect();
  let inTransaction = false;
  try {
    const { rows } = await client.query<{ name: string }>("select current_database() as name");
    const name = rows[0]?.name ?? "";
    if (!name.endsWith("_test") && !name.endsWith("_e2e")) return;
    const tables = await client.query<{ name: string }>(
      "select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname = 'public'",
    );
    if (tables.rows.length === 0) return;
    await client.query("begin");
    inTransaction = true;
    await client.query("alter table audit_entries disable trigger audit_entries_no_truncate");
    await client.query(`truncate ${tables.rows.map((t) => t.name).join(", ")} restart identity cascade`);
    await client.query("alter table audit_entries enable trigger audit_entries_no_truncate");
    await client.query("commit");
  } catch (err) {
    // Only a transaction that began is rolled back; a failing rollback must not hide the first error.
    if (inTransaction) await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
