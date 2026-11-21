import { and, desc, eq } from "drizzle-orm";
import { afterAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { currentTotp } from "../../auth/totp.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, users } from "../../db/schema/index.ts";
import { hours } from "../../lib/clock.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import {
  TEST_OPTIONS,
  cookieFrom,
  fakeClock,
  seedLoginUser,
  sessionFor,
  uniqueEmail,
} from "../../test/helpers.ts";

// US-03 Log in securely (FR-AUTH-004 to -008, NFR-SEC-003/004) against a real PostgreSQL.
const url = process.env.DATABASE_URL;
const DAY = hours(24);

describe.skipIf(!url)("US-03 log in securely", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const apps: ReturnType<typeof buildApp>[] = [];
  afterAll(async () => {
    await Promise.all(apps.map((a) => a.close()));
    await pool.end();
  });

  /** Each test gets its own clock and app, so moving time in one test never affects another. */
  function setup(extra: Partial<Parameters<typeof buildApp>[0]> = {}) {
    const clock = fakeClock();
    const mailer = memoryMailer();
    const app = buildApp({ pool, clock, mailer, appUrl: "https://uk.test", ...TEST_OPTIONS, ...extra });
    apps.push(app);
    const post = (path: string, payload: object, cookie = "") =>
      app.inject({ method: "POST", url: `/api/v1/auth/${path}`, payload, headers: { cookie } });
    const login = (email: string, password: string, cookie = "") =>
      post("login", { email, password }, cookie);
    const me = (cookie: string) => app.inject({ method: "GET", url: "/api/v1/me", headers: { cookie } });
    return { clock, mailer, app, post, login, me };
  }

  test("TC-AUTH-004.3 password, then the 6-digit code: signed in, /me answers, the login is audited", async () => {
    const { clock, post, login, me } = setup();
    const u = await seedLoginUser(db, "admin");

    const step1 = await login(u.email, u.password);
    expect(step1.statusCode).toBe(200);
    expect(step1.json()).toEqual({ totpRequired: true });
    // No session yet: only the short-lived pending cookie.
    expect(cookieFrom(step1, "uk_session")).toBe("");
    const pending = cookieFrom(step1, "uk_pending");

    const step2 = await post("login/totp", { code: currentTotp(u.secret, clock) }, pending);
    expect(step2.statusCode).toBe(200);
    const session = cookieFrom(step2, "uk_session");
    expect(step2.headers["set-cookie"]?.toString()).toMatch(
      /uk_session=[^;]+;.*HttpOnly.*Secure.*SameSite=Lax/,
    );

    const who = await me(session);
    expect(who.statusCode).toBe(200);
    expect(who.json()).toMatchObject({
      user: { email: u.email, role: "admin" },
      csrfToken: step2.json().csrfToken,
    });

    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "auth.login"), eq(auditEntries.userId, u.id)));
    expect(entry?.details).toMatchObject({ method: "totp" });
  });

  test("an unknown email and a wrong password get the same answer", async () => {
    const { login } = setup();
    const u = await seedLoginUser(db);
    const unknown = await login(uniqueEmail("nobody"), u.password);
    const wrong = await login(u.email, "not-the-password-at-all");
    expect([unknown.statusCode, wrong.statusCode]).toEqual([401, 401]);
    expect(unknown.json()).toEqual(wrong.json());
  });

  test("TC-AUTH-005 five wrong passwords lock the account for 15 minutes, even against the right one", async () => {
    const { clock, login } = setup();
    const u = await seedLoginUser(db);

    for (let i = 0; i < 5; i++) {
      expect((await login(u.email, `wrong-password-${i}`)).json().error.code).toBe("INVALID_CREDENTIALS");
    }
    const sixth = await login(u.email, u.password);
    expect(sixth.statusCode).toBe(403);
    expect(sixth.json().error.code).toBe("ACCOUNT_LOCKED");

    const [locked] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "auth.locked"), eq(auditEntries.userId, u.id)));
    expect(locked).toBeDefined();

    clock.advance(15 * 60_000 + 1);
    expect((await login(u.email, u.password)).json()).toEqual({ totpRequired: true });
  });

  test("TC-AUTH-005.2 wrong 2FA codes count towards the lockout too", async () => {
    const { clock, post, login } = setup();
    const u = await seedLoginUser(db);
    const pending = cookieFrom(await login(u.email, u.password), "uk_pending");
    const wrongCode = currentTotp(u.secret, clock) === "000000" ? "111111" : "000000";

    for (let i = 0; i < 5; i++)
      expect((await post("login/totp", { code: wrongCode }, pending)).statusCode).toBe(400);
    const right = await post("login/totp", { code: currentTotp(u.secret, clock) }, pending);
    expect(right.json().error.code).toBe("ACCOUNT_LOCKED");
  });

  test("TC-AUTH-007 a trusted device skips the code for 30 days, then asks again", async () => {
    const { clock, post, login } = setup();
    const u = await seedLoginUser(db);

    const pending = cookieFrom(await login(u.email, u.password), "uk_pending");
    const step2 = await post(
      "login/totp",
      { code: currentTotp(u.secret, clock), trustDevice: true },
      pending,
    );
    const trusted = cookieFrom(step2, "uk_trusted");
    expect(trusted).not.toBe("");

    clock.advance(29 * DAY);
    const day29 = await login(u.email, u.password, trusted);
    expect(day29.json()).toMatchObject({ totpRequired: false });
    expect(cookieFrom(day29, "uk_session")).not.toBe("");
    // The password is still required: the trusted cookie alone gets nowhere.
    expect((await login(u.email, "not-the-password-at-all", trusted)).statusCode).toBe(401);

    clock.advance(2 * DAY);
    expect((await login(u.email, u.password, trusted)).json()).toEqual({ totpRequired: true });
  });

  test("a trusted-device cookie belongs to one user only", async () => {
    const { clock, post, login } = setup();
    const a = await seedLoginUser(db);
    const b = await seedLoginUser(db);
    const pending = cookieFrom(await login(a.email, a.password), "uk_pending");
    const trusted = cookieFrom(
      await post("login/totp", { code: currentTotp(a.secret, clock), trustDevice: true }, pending),
      "uk_trusted",
    );
    expect((await login(b.email, b.password, trusted)).json()).toEqual({ totpRequired: true });
  });

  test("TC-AUTH-004.4 a recovery code works instead of the 6-digit code, once", async () => {
    const { post, login } = setup();
    const u = await seedLoginUser(db);
    const code = u.recoveryCodes[0]?.toUpperCase() ?? "";

    const first = cookieFrom(await login(u.email, u.password), "uk_pending");
    expect((await post("login/totp", { recoveryCode: code }, first)).statusCode).toBe(200);

    const again = cookieFrom(await login(u.email, u.password), "uk_pending");
    expect((await post("login/totp", { recoveryCode: code }, again)).json().error.code).toBe("TOTP_INVALID");
  });

  test("the code step needs the pending cookie from step 1", async () => {
    const { clock, post } = setup();
    const u = await seedLoginUser(db);
    const res = await post("login/totp", { code: currentTotp(u.secret, clock) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("LOGIN_EXPIRED");
  });

  test("TC-AUTH-008 reset by email: 1-hour single-use link, signs out everywhere, 2FA still required", async () => {
    const { clock, mailer, app, post, login, me } = setup();
    const u = await seedLoginUser(db);
    // Signed in on a trusted device before the reset.
    const pending = cookieFrom(await login(u.email, u.password), "uk_pending");
    const step2 = await post(
      "login/totp",
      { code: currentTotp(u.secret, clock), trustDevice: true },
      pending,
    );
    const oldSession = cookieFrom(step2, "uk_session");
    const trusted = cookieFrom(step2, "uk_trusted");

    // Unknown email: same 202, no mail.
    expect((await post("password-reset", { email: uniqueEmail("nobody") })).statusCode).toBe(202);
    expect(mailer.sent).toHaveLength(0);

    expect((await post("password-reset", { email: u.email })).statusCode).toBe(202);
    expect(mailer.sent.at(-1)).toMatchObject({ to: u.email, subject: "Reset your UnitKeeper password" });
    const token = mailer.sent.at(-1)?.text.match(/\/reset\/([\w-]+)/)?.[1] ?? "";
    const checkLink = (t: string) => app.inject({ method: "GET", url: `/api/v1/auth/password-reset/${t}` });
    // The page checks the link when it opens.
    expect((await checkLink(token)).json()).toEqual({ valid: true });
    expect((await checkLink("not-a-real-token")).json().error.code).toBe("RESET_INVALID");

    expect((await post(`password-reset/${token}`, { password: "password123456" })).json().error.code).toBe(
      "PASSWORD_COMMON",
    );
    expect((await post(`password-reset/${token}`, { password: "nasi-lemak-sambal-pedas" })).statusCode).toBe(
      204,
    );
    expect((await post(`password-reset/${token}`, { password: "another-new-password!" })).statusCode).toBe(
      404,
    );
    // A used link looks exactly like an unknown one.
    expect((await checkLink(token)).json()).toEqual((await checkLink("not-a-real-token")).json());

    expect((await me(oldSession)).statusCode).toBe(401);
    expect((await login(u.email, u.password)).statusCode).toBe(401);
    // The trusted device was forgotten too, so the new password still leads to the code step.
    expect((await login(u.email, "nasi-lemak-sambal-pedas", trusted)).json()).toEqual({ totpRequired: true });

    // A second link expires after an hour.
    await post("password-reset", { email: u.email });
    const late = mailer.sent.at(-1)?.text.match(/\/reset\/([\w-]+)/)?.[1] ?? "";
    clock.advance(hours(1) + 1);
    expect((await checkLink(late)).statusCode).toBe(410);
    const expired = await app.inject({
      method: "POST",
      url: `/api/v1/auth/password-reset/${late}`,
      payload: { password: "yet-another-new-password" },
    });
    expect(expired.statusCode).toBe(410);
  });

  test("logout ends the session", async () => {
    const { clock, app, me } = setup();
    const u = await seedLoginUser(db);
    const headers = await sessionFor(db, u.id, clock);
    const out = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers });
    expect(out.statusCode).toBe(204);
    expect((await me(headers.cookie)).statusCode).toBe(401);
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.userId, u.id))
      .orderBy(desc(auditEntries.at))
      .limit(1);
    expect(entry?.action).toBe("auth.logout");
  });

  test("TC-SEC-004 the /auth endpoints are rate-limited per IP", async () => {
    const { login } = setup({ authRateLimit: { max: 3, timeWindow: 60_000 } });
    const email = uniqueEmail("flood");
    for (let i = 0; i < 3; i++) expect((await login(email, "whatever-password")).statusCode).toBe(401);
    const fourth = await login(email, "whatever-password");
    expect(fourth.statusCode).toBe(429);
    expect(fourth.json().error.code).toBe("RATE_LIMITED");
  });

  test("a deactivated user can't log in", async () => {
    const { login } = setup();
    const u = await seedLoginUser(db);
    await db.update(users).set({ status: "deactivated" }).where(eq(users.id, u.id));
    expect((await login(u.email, u.password)).json().error.code).toBe("INVALID_CREDENTIALS");
  });
});
