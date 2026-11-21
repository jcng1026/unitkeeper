import type { Db } from "../db/client.ts";
import { createSession } from "../auth/session.ts";
import { users } from "../db/schema/index.ts";
import type { Clock } from "../lib/clock.ts";
import { newId } from "../lib/security.ts";

/** Fixed keys for tests only; real ones come from .env (TOTP_KEY, SESSION_SECRET). */
export const TEST_KEYS = { totpKey: Buffer.alloc(32, 7), cookieSecret: "test-only-cookie-secret-0123456789" };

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
