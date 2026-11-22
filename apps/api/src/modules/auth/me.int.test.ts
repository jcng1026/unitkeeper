import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, users } from "../../db/schema/index.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedLoginUser, seedUser, sessionFor } from "../../test/helpers.ts";

// US-05 Choose my language (FR-AUTH-014, NFR-LOC-001) against a real PostgreSQL.
//
// ✍️  YOUR STORY. These tests are written first and fail until you build PATCH /api/v1/me.
// The guide is docs/learning/us-05-language.md. Run just this file with:
//   npx vitest run src/modules/auth/me.int.test.ts --root apps/api
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-05 choose my language (API)", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const mailer = memoryMailer();
  const app = buildApp({ pool, clock, mailer, appUrl: "https://uk.test", ...TEST_OPTIONS });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const patchMe = (headers: Record<string, string>, payload: object) =>
    app.inject({ method: "PATCH", url: "/api/v1/me", headers, payload });
  const getMe = (headers: Record<string, string>) =>
    app.inject({ method: "GET", url: "/api/v1/me", headers });

  test("TC-AUTH-014.1 any signed-in user can change their own language; it is saved and audited", async () => {
    // An Agent on purpose: this is everyone's own setting, not an Admin power.
    const id = await seedUser(db, "agent", "lim");
    const headers = await sessionFor(db, id, clock);

    const res = await patchMe(headers, { language: "zh-CN" });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ id, language: "zh-CN" });

    // Saved: /me (what the web app reads after every reload) and the database agree.
    expect((await getMe(headers)).json().user.language).toBe("zh-CN");
    const [row] = await db.select().from(users).where(eq(users.id, id));
    expect(row?.language).toBe("zh-CN");

    // FR-AUD-001 "settings changes": who changed what, from what to what.
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "user.language_changed"), eq(auditEntries.entityId, id)));
    expect(entry?.userId).toBe(id);
    expect(entry?.details).toEqual({ from: "en", to: "zh-CN" });
  });

  test("TC-AUTH-014.2 emails follow the saved language (here: the password reset email)", async () => {
    const u = await seedLoginUser(db, "agent");
    const headers = await sessionFor(db, u.id, clock);
    expect((await patchMe(headers, { language: "zh-CN" })).statusCode).toBe(200);

    await app.inject({ method: "POST", url: "/api/v1/auth/password-reset", payload: { email: u.email } });
    expect(mailer.sent.at(-1)).toMatchObject({ to: u.email, subject: "重设您的 UnitKeeper 密码" });
  });

  test("only English and 简体中文 are accepted", async () => {
    const headers = await sessionFor(db, await seedUser(db, "agent", "fr"), clock);
    const res = await patchMe(headers, { language: "fr" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_FAILED");
    expect(res.json().error.details.fields.map((f: { path: string }) => f.path)).toContain("language");
  });

  test("you can't sneak other fields in: sending a role is refused and changes nothing", async () => {
    // "Mass assignment": if the server copied every field it received, an Agent could make themselves Admin.
    const id = await seedUser(db, "agent", "sneaky");
    const headers = await sessionFor(db, id, clock);
    const res = await patchMe(headers, { language: "en", role: "admin" });
    expect(res.statusCode).toBe(400);
    const [row] = await db.select().from(users).where(eq(users.id, id));
    expect(row?.role).toBe("agent");
  });

  test("it is a write like any other: no session → 401, no CSRF header → 403", async () => {
    const headers = await sessionFor(db, await seedUser(db, "agent", "csrf"), clock);
    expect((await patchMe({}, { language: "zh-CN" })).statusCode).toBe(401);
    const noCsrf = await patchMe({ cookie: headers.cookie ?? "" }, { language: "zh-CN" });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().error.code).toBe("CSRF_INVALID");
  });
});
