import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { audit } from "../audit/write.ts";
import { currentTotp, newTotpSecret } from "../auth/totp.ts";
import { loadEnv } from "../env.ts";
import { systemClock } from "../lib/clock.ts";
import { hashSecret } from "../lib/passwords.ts";
import { keyFromBase64, seal } from "../lib/secret-box.ts";
import { newId } from "../lib/security.ts";
import { createDb, createPool } from "./client.ts";
import { sessions, users } from "./schema/index.ts";

/**
 * Development only: two accounts for the end-of-sprint checks (CLAUDE.md, step 6), so both roles can be signed in
 * without anyone's own password or authenticator.
 *
 *   npm run check-accounts -w @unitkeeper/api          creates them, or gives them a new password and 2FA secret
 *   npm run check-accounts -w @unitkeeper/api -- code agent    the Agent's current 6-digit code (or: admin)
 *
 * The passwords and secrets are written only to data/check-accounts.json (git-ignored, like uploaded files),
 * never printed. Refuses to run in production.
 */
const FILE = fileURLToPath(new URL("../../../../data/check-accounts.json", import.meta.url));
const ACCOUNTS = [
  { role: "admin", email: "check-admin@unitkeeper.test", displayName: "Check Admin" },
  { role: "agent", email: "check-agent@unitkeeper.test", displayName: "Check Agent" },
] as const;

type Saved = { role: string; email: string; password: string; totpSecret: string }[];

loadEnv();
if (process.env.NODE_ENV === "production") {
  console.error("check-accounts is for development only.");
  process.exit(1);
}

const [command, role] = process.argv.slice(2);
if (command === "code") {
  const saved = JSON.parse(await readFile(FILE, "utf8")) as { accounts: Saved };
  const account = saved.accounts.find((a) => a.role === role);
  if (!account) {
    console.error('Which account? "code admin" or "code agent".');
    process.exit(1);
  }
  console.log(currentTotp(account.totpSecret, systemClock));
  process.exit(0);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL must be set (see .env.example).");
  process.exit(1);
}
const totpKey = keyFromBase64(process.env.TOTP_KEY, "TOTP_KEY");
const pool = createPool(url);
const db = createDb(pool);
const saved: Saved = [];
for (const account of ACCOUNTS) {
  const password = randomBytes(18).toString("base64url");
  const totpSecret = newTotpSecret();
  const now = new Date();
  await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, account.email));
    const id = existing?.id ?? newId();
    const values = {
      role: account.role,
      displayName: account.displayName,
      status: "active" as const,
      passwordHash: await hashSecret(password),
      totpSecretEnc: seal(totpKey, totpSecret, id),
      totpEnrolledAt: now,
    };
    if (existing) {
      await tx.update(users).set(values).where(eq(users.id, id));
      // The old password's sessions end with it.
      await tx.update(sessions).set({ revokedAt: now }).where(eq(sessions.userId, id));
    } else {
      await tx.insert(users).values({ id, email: account.email, ...values });
    }
    await audit(tx, {
      action: "user.check_account_set",
      userId: null,
      entityType: "user",
      entityId: id,
      details: { role: account.role, created: !existing },
    });
  });
  saved.push({ role: account.role, email: account.email, password, totpSecret });
}
await pool.end();
await mkdir(dirname(FILE), { recursive: true });
await writeFile(
  FILE,
  `${JSON.stringify({ note: "Development check accounts (git-ignored). Codes: npm run check-accounts -w @unitkeeper/api -- code agent", accounts: saved }, null, 2)}\n`,
);
console.log(`Check accounts ready: ${ACCOUNTS.map((a) => `${a.displayName} (${a.email})`).join(", ")}.`);
console.log("Passwords and 2FA secrets are in data/check-accounts.json.");
