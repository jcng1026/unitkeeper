import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.ts";

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 3_000,
    // Business logic works in Malaysia time explicitly (architecture §8); the session stays in UTC.
    options: "-c timezone=UTC",
  });
}

export function createDb(pool: pg.Pool) {
  return drizzle(pool, { schema });
}

export type Db = ReturnType<typeof createDb>;

/** Quick liveness check used by /health: true if the database answers within the timeout. */
export async function pingDb(pool: pg.Pool, timeoutMs = 2_000): Promise<boolean> {
  const timeout = new Promise<false>((resolve) => setTimeout(() => resolve(false), timeoutMs).unref());
  const ping = pool
    .query("select 1")
    .then(() => true)
    .catch(() => false);
  return Promise.race([ping, timeout]);
}
