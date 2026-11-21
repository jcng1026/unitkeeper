import { and, eq } from "drizzle-orm";
import { parseArgs } from "node:util";
import { createDb, createPool } from "../db/client.ts";
import { users } from "../db/schema/index.ts";
import { loadEnv } from "../env.ts";
import { systemClock } from "../lib/clock.ts";
import { AppError } from "../lib/errors.ts";
import { memoryMailer } from "../mail/mailer.ts";
import { inviteUser } from "../modules/users/invitations.ts";

/**
 * Creates the very first Admin (Sprint 1 Q1). Run on the server:
 *   npm run create-admin -w @unitkeeper/api -- --email you@example.com --name "Your Name"
 * It prints a one-time invitation link (valid 72 hours) instead of emailing it. It refuses to run once an
 * active Admin exists: after that, Admins are invited from inside the app.
 */
loadEnv();
const { values } = parseArgs({
  options: { email: { type: "string" }, name: { type: "string" }, lang: { type: "string", default: "en" } },
});
if (!values.email || !values.name) {
  console.error(
    'Usage: npm run create-admin -w @unitkeeper/api -- --email you@example.com --name "Your Name"',
  );
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (see .env.example).");
  process.exit(1);
}

const pool = createPool(url);
const db = createDb(pool);
try {
  const [activeAdmin] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.status, "active")));
  if (activeAdmin) {
    console.error("An active Admin already exists. Invite new Admins from inside UnitKeeper.");
    process.exitCode = 1;
  } else {
    const { link } = await inviteUser(
      {
        db,
        clock: systemClock,
        mailer: memoryMailer(),
        appUrl: process.env.APP_URL ?? "http://127.0.0.1:5173",
      },
      {
        email: values.email,
        displayName: values.name,
        role: "admin",
        invitedBy: null,
        language: values.lang === "zh-CN" ? "zh-CN" : "en",
      },
      { sendMail: false },
    );
    console.log(
      `Admin invitation created for ${values.email}. Open this link within 72 hours:\n\n  ${link}\n`,
    );
  }
} catch (err) {
  console.error(err instanceof AppError ? `Refused: ${err.code}` : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
