import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, invitations, users } from "../../db/schema/index.ts";
import { hashToken } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor, uniqueEmail } from "../../test/helpers.ts";

// US-01 Invite a user (FR-AUTH-001/002, FR-ACL-004, FR-AUD-001/003) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-01 invite a user", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const mailer = memoryMailer();
  const app = buildApp({ pool, clock, mailer, appUrl: "https://uk.test", ...TEST_OPTIONS });
  let admin: Record<string, string>;
  let adminId: string;
  let agent: Record<string, string>;

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    admin = await sessionFor(db, adminId, clock);
    agent = await sessionFor(db, await seedUser(db, "agent", "tan"), clock);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const invite = (headers: Record<string, string>, body: object) =>
    app.inject({ method: "POST", url: "/api/v1/users/invitations", headers, payload: body });

  /** The token is only in the emailed link: take it from the last mail sent. */
  const lastLinkToken = () => mailer.sent.at(-1)?.text.match(/\/invite\/([\w-]+)/)?.[1] ?? "";

  test("TC-AUTH-001.1 an Admin invites by email and role; the user shows as invited and gets one email", async () => {
    const email = uniqueEmail("lim");
    const res = await invite(admin, { email, displayName: "Lim", role: "agent" });

    expect(res.statusCode).toBe(201);
    expect(res.json().user).toMatchObject({ email, role: "agent", status: "invited" });
    expect(mailer.sent.at(-1)).toMatchObject({ to: email, subject: "You're invited to UnitKeeper" });

    const token = lastLinkToken();
    const [row] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.tokenHash, hashToken(token)));
    expect(row?.invitedBy).toBe(adminId);
    // Only the hash is stored: the raw token appears nowhere in the table.
    expect(row?.tokenHash.toString("base64url")).not.toBe(token);

    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "user.invited"), eq(auditEntries.entityId, res.json().user.id)));
    expect(entry?.userId).toBe(adminId);
  });

  test("TC-AUTH-002.1 the invitation link is valid, then expires after 72 hours", async () => {
    // Its own clock and app: moving time 73 hours would also expire the other tests' sessions.
    const ownClock = fakeClock();
    const ownMailer = memoryMailer();
    const ownApp = buildApp({
      pool,
      clock: ownClock,
      mailer: ownMailer,
      appUrl: "https://uk.test",
      ...TEST_OPTIONS,
    });
    const headers = await sessionFor(db, adminId, ownClock);
    await ownApp.inject({
      method: "POST",
      url: "/api/v1/users/invitations",
      headers,
      payload: { email: uniqueEmail("exp"), displayName: "Expiring", role: "agent" },
    });
    const token = ownMailer.sent.at(-1)?.text.match(/\/invite\/([\w-]+)/)?.[1] ?? "";

    const ok = await ownApp.inject({ method: "GET", url: `/api/v1/auth/invitations/${token}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().invitation).toMatchObject({ displayName: "Expiring", role: "agent" });

    ownClock.advance(73 * 3_600_000);
    const expired = await ownApp.inject({ method: "GET", url: `/api/v1/auth/invitations/${token}` });
    expect(expired.statusCode).toBe(410);
    expect(expired.json().error.code).toBe("INVITATION_EXPIRED");
    await ownApp.close();
  });

  test("TC-AUTH-002.2 a used or unknown link is refused the same way", async () => {
    await invite(admin, { email: uniqueEmail("used"), displayName: "Used", role: "agent" });
    const token = lastLinkToken();
    await db
      .update(invitations)
      .set({ usedAt: clock.now() })
      .where(eq(invitations.tokenHash, hashToken(token)));

    const used = await app.inject({ method: "GET", url: `/api/v1/auth/invitations/${token}` });
    const unknown = await app.inject({ method: "GET", url: "/api/v1/auth/invitations/not-a-real-token" });
    expect([used.statusCode, unknown.statusCode]).toEqual([404, 404]);
    expect(used.json()).toEqual(unknown.json());
  });

  test("TC-ACL-001 an Agent calling the invite API gets 404 and an access.denied audit entry", async () => {
    const res = await invite(agent, { email: uniqueEmail("x"), displayName: "X", role: "admin" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");

    const [denied] = await db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, "access.denied"))
      .orderBy(desc(auditEntries.at))
      .limit(1);
    expect(denied?.details).toMatchObject({ method: "POST", url: "/api/v1/users/invitations" });
  });

  test("no session → 401; missing CSRF header → 403", async () => {
    const body = { email: uniqueEmail("y"), displayName: "Y", role: "agent" };
    expect((await invite({}, body)).statusCode).toBe(401);
    const noCsrf = await invite({ cookie: admin.cookie ?? "" }, body);
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().error.code).toBe("CSRF_INVALID");
  });

  test("invalid input → 400 with the failing fields; a duplicate email (any case) → 409", async () => {
    const bad = await invite(admin, { email: "not-an-email", displayName: "", role: "owner" });
    expect(bad.statusCode).toBe(400);
    expect(
      bad
        .json()
        .error.details.fields.map((f: { path: string }) => f.path)
        .sort(),
    ).toEqual(["displayName", "email", "role"]);

    const email = uniqueEmail("dup");
    await invite(admin, { email, displayName: "Dup", role: "agent" });
    const again = await invite(admin, { email: email.toUpperCase(), displayName: "Dup", role: "agent" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("EMAIL_TAKEN");
  });

  test("TC-AUD-003 the audit log cannot be edited or deleted by the app role", async () => {
    await expect(pool.query("update audit_entries set action = 'x'")).rejects.toThrow();
    await expect(pool.query("delete from audit_entries")).rejects.toThrow();
    const [{ count }] = (await pool.query("select count(*)::int as count from audit_entries")).rows;
    expect(count).toBeGreaterThan(0);
  });

  test("an expired session is refused and revoked (FR-AUTH-006)", async () => {
    const ownClock = fakeClock();
    const ownApp = buildApp({ pool, clock: ownClock, mailer: memoryMailer(), ...TEST_OPTIONS });
    const id = await seedUser(db, "admin", "idle");
    const headers = await sessionFor(db, id, ownClock);
    ownClock.advance(12 * 3_600_000 + 1);
    const res = await ownApp.inject({
      method: "POST",
      url: "/api/v1/users/invitations",
      headers,
      payload: { email: uniqueEmail("z"), displayName: "Z", role: "agent" },
    });
    await ownApp.close();
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("SESSION_EXPIRED");
    const [u] = await db.select().from(users).where(eq(users.id, id));
    expect(u?.status).toBe("active");
  });
});
