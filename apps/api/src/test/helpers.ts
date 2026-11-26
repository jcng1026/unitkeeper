import { TEST_FILES_DIR } from "./files-dir.ts";
import type { Db } from "../db/client.ts";
import type { LightMyRequestResponse } from "fastify";
import { createSession } from "../auth/session.ts";
import { newTotpSecret, normaliseRecoveryCode } from "../auth/totp.ts";
import { recoveryCodes, users } from "../db/schema/index.ts";
import type { Clock } from "../lib/clock.ts";
import { hashSecret } from "../lib/passwords.ts";
import { seal } from "../lib/secret-box.ts";
import { newId } from "../lib/security.ts";

/** Fixed settings for tests only; real keys come from .env (TOTP_KEY, SESSION_SECRET). */
export const TEST_OPTIONS = {
  totpKey: Buffer.alloc(32, 7),
  cookieSecret: "test-only-cookie-secret-0123456789",
  // Tests send many requests from one address; the rate limit gets its own test.
  authRateLimit: { max: 10_000, timeWindow: 60_000 },
  // Uploaded files in tests go to the system's temp folder, never into the repo's data/files.
  filesDir: TEST_FILES_DIR,
  // Off here: see AppOptions.remindNewTenancies. The reminder tests turn it on.
  remindNewTenancies: false,
};

/** A clock tests can move: `clock.advance(73 * 3_600_000)` jumps past an invitation's expiry. */
export function fakeClock(start = new Date("2027-03-16T01:00:00Z")): Clock & { advance(ms: number): void } {
  let t = start.getTime();
  return { now: () => new Date(t), advance: (ms) => void (t += ms) };
}

/** Unique email per test run, so tests never collide with each other or with old rows in the dev database. */
export const uniqueEmail = (label: string) => `${label}.${newId()}@example.com`;

/** Creates an active user with 2FA set up, directly in the database (sign-in itself is tested in US-03). */
export async function seedUser(db: Db, role: "admin" | "agent", label: string = role) {
  const id = newId();
  await db.insert(users).values({
    id,
    email: uniqueEmail(label),
    displayName: label,
    role,
    status: "active",
    totpEnrolledAt: new Date(),
  });
  return id;
}

/** Opens a session for a user and returns the cookie and CSRF headers a signed-in browser would send. */
export async function sessionFor(db: Db, userId: string, clock: Clock) {
  const { token, csrfToken } = await createSession(db, userId, clock);
  return { cookie: `uk_session=${token}`, "x-csrf-token": csrfToken };
}

/** An active user who can really log in: a known password, a TOTP secret and two recovery codes. */
export async function seedLoginUser(db: Db, role: "admin" | "agent" = "agent") {
  const id = newId();
  const email = uniqueEmail("login");
  const password = "kopi-o-kosong-at-7am";
  const secret = newTotpSecret();
  const codes = ["abcde-fghjk", "mnpqr-stuvw"];
  await db.insert(users).values({
    id,
    email,
    displayName: "Login",
    role,
    status: "active",
    passwordHash: await hashSecret(password),
    totpSecretEnc: seal(TEST_OPTIONS.totpKey, secret, id),
    totpEnrolledAt: new Date(),
  });
  await db.insert(recoveryCodes).values(
    await Promise.all(
      codes.map(async (c) => ({
        id: newId(),
        userId: id,
        codeHash: await hashSecret(normaliseRecoveryCode(c)),
      })),
    ),
  );
  return { id, email, password, secret, recoveryCodes: codes };
}

/** "name=value" from a response's Set-Cookie header, ready to send back as a Cookie header. */
export function cookieFrom(res: LightMyRequestResponse, name: string): string {
  const all = [res.headers["set-cookie"] ?? []].flat();
  return all.find((c) => c.startsWith(`${name}=`))?.split(";")[0] ?? "";
}
