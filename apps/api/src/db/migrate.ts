import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadEnv } from "../env.ts";

// Applies every pending migration in order, as the schema owner (never as uk_app).
loadEnv();
const url = process.env.DATABASE_URL_OWNER;
if (!url) {
  console.error("DATABASE_URL_OWNER is not set (see .env.example).");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await migrate(drizzle(pool), { migrationsFolder: fileURLToPath(new URL("./migrations", import.meta.url)) });
  console.log("Migrations applied.");
} finally {
  await pool.end();
}
