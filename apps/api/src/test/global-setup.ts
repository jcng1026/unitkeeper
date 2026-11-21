import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import pg from "pg";

/** Before any test runs: bring the test database's schema up to date (no manual migrate step needed). */
export default async function setup() {
  const url = process.env.DATABASE_URL_OWNER;
  if (!url) return; // no database configured: database tests skip themselves
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), {
      migrationsFolder: fileURLToPath(new URL("../db/migrations", import.meta.url)),
    });
  } finally {
    await pool.end();
  }
}
