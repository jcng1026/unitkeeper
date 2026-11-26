import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { newTotpSecret } from "../auth/totp.ts";
import { loadEnv } from "../env.ts";
import { keyFromBase64 } from "../lib/secret-box.ts";
import { emptyTestDatabase } from "../test/empty-db.ts";
import { type SignInAccount, setSignInAccount } from "./accounts.ts";
import { createDb } from "./client.ts";

/**
 * End-to-end tests only (apps/web/e2e, run by their setup project): makes the `*_e2e` database ready for a run.
 * Creates it if this machine's database volume predates it, applies the migrations, empties every table, and adds
 * an Admin and an Agent with 2FA set up. Their passwords and 2FA secrets go only to data/e2e-accounts.json
 * (git-ignored), for the tests to sign in with. Refuses any database not named `*_e2e`.
 *
 *   DATABASE_URL_OWNER=postgres://uk_owner:…/unitkeeper_e2e npm run e2e:setup -w @unitkeeper/api
 */
const FILE = fileURLToPath(new URL("../../../../data/e2e-accounts.json", import.meta.url));
const ACCOUNTS = [
  { role: "admin", email: "e2e-admin@unitkeeper.test", displayName: "E2E Admin" },
  { role: "agent", email: "e2e-agent@unitkeeper.test", displayName: "E2E Agent" },
] as const;

loadEnv();
const url = process.env.DATABASE_URL_OWNER;
const database = url ? decodeURIComponent(new URL(url).pathname.slice(1)) : "";
if (!url || !database.endsWith("_e2e") || process.env.NODE_ENV === "production") {
  console.error(
    "e2e:setup needs DATABASE_URL_OWNER pointing at a database named *_e2e (outside production).",
  );
  process.exit(1);
}

// A volume created before this database existed (ops/db/init/02-test-db.sh) doesn't have it yet.
const admin = new pg.Client({
  connectionString: Object.assign(new URL(url), { pathname: "/postgres" }).toString(),
});
await admin.connect();
try {
  const { rowCount } = await admin.query("select 1 from pg_database where datname = $1", [database]);
  if (!rowCount) await admin.query(`create database ${pg.escapeIdentifier(database)}`);
} finally {
  await admin.end();
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await migrate(drizzle(pool), { migrationsFolder: fileURLToPath(new URL("./migrations", import.meta.url)) });
  await emptyTestDatabase(pool);
  const totpKey = keyFromBase64(process.env.TOTP_KEY, "TOTP_KEY");
  const db = createDb(pool);
  const accounts: SignInAccount[] = [];
  for (const account of ACCOUNTS) {
    const saved = {
      ...account,
      password: randomBytes(18).toString("base64url"),
      totpSecret: newTotpSecret(),
    };
    await setSignInAccount(db, totpKey, saved);
    accounts.push(saved);
  }
  await mkdir(dirname(FILE), { recursive: true });
  await writeFile(
    FILE,
    `${JSON.stringify({ note: "End-to-end test accounts (git-ignored).", accounts }, null, 2)}\n`,
  );
  console.log(`e2e database ${database} ready: emptied, ${accounts.length} accounts.`);
} finally {
  await pool.end();
}
