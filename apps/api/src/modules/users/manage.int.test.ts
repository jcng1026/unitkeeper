import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { currentTotp } from "../../auth/totp.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, users } from "../../db/schema/index.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import {
  TEST_OPTIONS,
  cookieFrom,
  fakeClock,
  seedLoginUser,
  seedUser,
  sessionFor,
  uniqueEmail,
} from "../../test/helpers.ts";
import { changeRole } from "./admin.ts";
import { inviteUser } from "./invitations.ts";

// US-04 Manage sessions and users (FR-AUTH-009/010/012/013, FR-AUD-001) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-04 manage sessions and users", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let admin: Record<string, string>;
  let adminId: string;

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    admin = await sessionFor(db, adminId, clock);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const call = (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    headers: object,
    payload?: object,
  ) => app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  const me = (headers: Record<string, string>) => call("GET", "/me", headers);
  const login = (email: string, password: string) => call("POST", "/auth/login", {}, { email, password });
  const lastAudit = async (action: string, entityId: string) =>
    (
      await db
        .select()
        .from(auditEntries)
        .where(and(eq(auditEntries.action, action), eq(auditEntries.entityId, entityId)))
    ).at(-1);

  test("TC-AUTH-009 revoking one of two sessions signs out only that device, and is audited", async () => {
    const lim = await seedLoginUser(db, "agent");
    const phone = await sessionFor(db, lim.id, clock);
    const laptop = await sessionFor(db, lim.id, clock);

    const list = await call("GET", `/users/${lim.id}/sessions`, admin);
    expect(list.statusCode).toBe(200);
    expect(list.json().sessions).toHaveLength(2);

    const phoneSession = list.json().sessions[1].id;
    expect((await call("DELETE", `/sessions/${phoneSession}`, admin)).statusCode).toBe(204);
    const stillOpen = (await call("GET", `/users/${lim.id}/sessions`, admin)).json().sessions;
    expect(stillOpen).toHaveLength(1);

    // Exactly one of the two devices is signed out; the other keeps working.
    const answers = [(await me(phone)).statusCode, (await me(laptop)).statusCode].sort();
    expect(answers).toEqual([200, 401]);
    expect((await lastAudit("session.revoked", lim.id))?.details).toMatchObject({ sessionId: phoneSession });

    // Revoking it again: it no longer exists as an active session.
    expect((await call("DELETE", `/sessions/${phoneSession}`, admin)).statusCode).toBe(404);
  });

  test("the user list shows status, 2FA and active sessions, and is Admin-only", async () => {
    const lim = await seedLoginUser(db, "agent");
    await sessionFor(db, lim.id, clock);
    const res = await call("GET", "/users", admin);
    expect(res.statusCode).toBe(200);
    const row = res.json().users.find((u: { id: string }) => u.id === lim.id);
    expect(row).toMatchObject({ email: lim.email, role: "agent", status: "active", totpEnrolled: true });
    expect(row.activeSessions).toBe(1);
    expect(row).not.toHaveProperty("passwordHash");

    const agent = await sessionFor(db, lim.id, clock);
    expect((await call("GET", "/users", agent)).statusCode).toBe(404);
    expect((await call("POST", `/users/${adminId}/deactivate`, agent)).statusCode).toBe(404);
  });

  test("TC-AUTH-010 deactivation ends every session and blocks sign-in; the user stays on record", async () => {
    const lim = await seedLoginUser(db, "agent");
    const s1 = await sessionFor(db, lim.id, clock);
    const s2 = await sessionFor(db, lim.id, clock);

    const res = await call("POST", `/users/${lim.id}/deactivate`, admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ id: lim.id, status: "deactivated" });
    expect([(await me(s1)).statusCode, (await me(s2)).statusCode]).toEqual([401, 401]);
    expect((await login(lim.email, lim.password)).json().error.code).toBe("INVALID_CREDENTIALS");
    expect((await lastAudit("user.deactivated", lim.id))?.details).toMatchObject({ sessionsEnded: 2 });

    // Never deleted: still in the list (and on every record they made), just deactivated.
    const listed = (await call("GET", "/users", admin))
      .json()
      .users.find((u: { id: string }) => u.id === lim.id);
    expect(listed.status).toBe("deactivated");
    // Their sessions ended, but when they were last active is still known.
    expect(listed.activeSessions).toBe(0);
    // ISO 8601 like every other date in the API, so every browser can read it.
    expect(listed.lastSeenAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    // Reactivated, they sign in again as usual.
    expect((await call("POST", `/users/${lim.id}/reactivate`, admin)).json().user.status).toBe("active");
    expect((await login(lim.email, lim.password)).json()).toEqual({ totpRequired: true });
  });

  test("deactivating someone still invited cancels their invitation link", async () => {
    const { userId, link } = await inviteUser(
      { db, clock, mailer: memoryMailer(), appUrl: "https://uk.test" },
      { email: uniqueEmail("inv"), displayName: "Invitee", role: "agent", invitedBy: adminId },
      { sendMail: false },
    );
    const token = link.split("/invite/")[1] ?? "";
    expect((await call("GET", `/auth/invitations/${token}`, {})).statusCode).toBe(200);
    await call("POST", `/users/${userId}/deactivate`, admin);
    expect((await call("GET", `/auth/invitations/${token}`, {})).json().error.code).toBe(
      "INVITATION_INVALID",
    );
    // Reactivating someone who never finished goes back to "invited", not "active".
    expect((await call("POST", `/users/${userId}/reactivate`, admin)).json().user.status).toBe("invited");
  });

  test("TC-AUTH-013 after a 2FA reset: signed out, old codes dead, next sign-in sets up 2FA again", async () => {
    const lim = await seedLoginUser(db, "agent");
    const before = await sessionFor(db, lim.id, clock);

    const reset = await call("POST", `/users/${lim.id}/reset-totp`, admin);
    expect(reset.json().user).toMatchObject({ status: "active", totpEnrolled: false });
    expect((await me(before)).statusCode).toBe(401);
    expect(await lastAudit("user.totp_reset", lim.id)).toBeDefined();

    // Password → straight to setting up 2FA, with a new QR code.
    const step1 = await login(lim.email, lim.password);
    expect(step1.json()).toMatchObject({ totpRequired: false, enrolmentRequired: true });
    const { secret } = step1.json().totp;
    expect(secret).not.toBe(lim.secret);

    const step2 = await call(
      "POST",
      "/auth/totp/enrol",
      { cookie: cookieFrom(step1, "uk_pending") },
      { code: currentTotp(secret, clock) },
    );
    expect(step2.statusCode).toBe(200);
    expect(step2.json().recoveryCodes).toHaveLength(10);
    expect((await me({ cookie: cookieFrom(step2, "uk_session") })).statusCode).toBe(200);
    expect((await lastAudit("user.enrolled", lim.id))?.details).toMatchObject({ reenrolment: true });

    // An old recovery code no longer works.
    const again = await login(lim.email, lim.password);
    const old = await call(
      "POST",
      "/auth/login/totp",
      { cookie: cookieFrom(again, "uk_pending") },
      { recoveryCode: lim.recoveryCodes[0] },
    );
    expect(old.json().error.code).toBe("TOTP_INVALID");
  });

  test("ids are validated; unknown users are 404", async () => {
    expect((await call("POST", "/users/not-a-uuid/deactivate", admin)).statusCode).toBe(400);
    expect(
      (await call("POST", "/users/019a0000-0000-7000-8000-000000000000/deactivate", admin)).statusCode,
    ).toBe(404);
  });

  describe("TC-AUTH-012 the last active Admin", () => {
    // These tests need to know exactly how many Admins are active, but the test database is shared with the
    // other test files, which leave Admins behind. So: deactivate every Admin first, then make our own.
    // (The files run one after another, never at the same time.)
    beforeAll(async () => {
      await db.update(users).set({ status: "deactivated" }).where(eq(users.role, "admin"));
    });

    test("can't be demoted or deactivated, not even by themselves; with a second Admin, they can", async () => {
      const soloId = await seedUser(db, "admin", "solo");
      const solo = await sessionFor(db, soloId, clock);

      const demote = await call("PATCH", `/users/${soloId}`, solo, { role: "agent" });
      expect(demote.statusCode).toBe(409);
      expect(demote.json().error.code).toBe("LAST_ADMIN");
      expect((await call("POST", `/users/${soloId}/deactivate`, solo)).json().error.code).toBe("LAST_ADMIN");

      const secondId = await seedUser(db, "admin", "second");
      const res = await call("PATCH", `/users/${soloId}`, solo, { role: "agent" });
      expect(res.json().user.role).toBe("agent");
      expect((await lastAudit("user.role_changed", soloId))?.details).toEqual({ from: "admin", to: "agent" });
      // The change applies on the next request: the former Admin can't manage users any more.
      expect((await call("GET", "/users", solo)).statusCode).toBe(404);

      await db.update(users).set({ status: "deactivated" }).where(eq(users.id, secondId));
    });

    test("two Admins demoting each other at the same moment: exactly one succeeds", async () => {
      const aId = await seedUser(db, "admin", "a");
      const bId = await seedUser(db, "admin", "b");
      // Two connections ready in the pool, so neither transaction waits for a new one to open and they overlap.
      await Promise.all([pool.query("select pg_sleep(0.05)"), pool.query("select pg_sleep(0.05)")]);

      // Straight to the service, not through HTTP: the requests' Admin checks would otherwise run one after the
      // other, and the second would just find its sender already demoted. Here two transactions really overlap.
      const results = await Promise.allSettled([
        changeRole({ db, clock }, aId, bId, "agent"),
        changeRole({ db, clock }, bId, aId, "agent"),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      const failed = results.find((r) => r.status === "rejected");
      expect((failed as PromiseRejectedResult).reason).toMatchObject({ code: "LAST_ADMIN" });
      const admins = await db
        .select()
        .from(users)
        .where(and(eq(users.role, "admin"), eq(users.status, "active")));
      expect(admins).toHaveLength(1);
    });
  });
});
