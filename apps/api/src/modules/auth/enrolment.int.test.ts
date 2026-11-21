import type { LightMyRequestResponse } from "fastify";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { currentTotp } from "../../auth/totp.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, invitations, recoveryCodes, users } from "../../db/schema/index.ts";
import { open } from "../../lib/secret-box.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_KEYS, fakeClock, sessionFor, uniqueEmail } from "../../test/helpers.ts";
import { inviteUser } from "../users/invitations.ts";

// US-02 First login with 2FA (FR-AUTH-002/003/004, NFR-SEC-002) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

/** "name=value" from a response's Set-Cookie header, ready to send back as a Cookie header. */
function cookieFrom(res: LightMyRequestResponse, name: string): string {
  const all = [res.headers["set-cookie"] ?? []].flat();
  return all.find((c) => c.startsWith(`${name}=`))?.split(";")[0] ?? "";
}

describe.skipIf(!url)("US-02 first login with 2FA", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_KEYS });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  /** A fresh invitation, made the way an Admin would; returns the link's token. */
  async function invited(role: "admin" | "agent" = "agent") {
    const email = uniqueEmail("new");
    const { userId, link } = await inviteUser(
      { db, clock, mailer: memoryMailer(), appUrl: "https://uk.test" },
      { email, displayName: "New", role, invitedBy: null },
      { sendMail: false },
    );
    return { userId, email, token: link.split("/invite/")[1] ?? "" };
  }

  const accept = (token: string, password: string) =>
    app.inject({ method: "POST", url: `/api/v1/auth/invitations/${token}/accept`, payload: { password } });
  const enrol = (cookie: string, code: string) =>
    app.inject({ method: "POST", url: "/api/v1/auth/totp/enrol", headers: { cookie }, payload: { code } });

  test("TC-AUTH-003.1 a short or common password is rejected and nothing is stored", async () => {
    const { userId, token } = await invited();

    const short = await accept(token, "short-pass1");
    expect(short.statusCode).toBe(400);
    expect(short.json().error.details.fields[0].path).toBe("password");

    const common = await accept(token, "password123456");
    expect(common.statusCode).toBe(400);
    expect(common.json().error.code).toBe("PASSWORD_COMMON");

    const [u] = await db.select().from(users).where(eq(users.id, userId));
    expect([u?.status, u?.passwordHash, u?.totpSecretEnc]).toEqual(["invited", null, null]);
  });

  test("TC-AUTH-004.1 set password → scan QR → correct code: active, signed in, 10 recovery codes once", async () => {
    const { userId, token } = await invited("admin");

    const step1 = await accept(token, "kopi-o-kosong-at-7am");
    expect(step1.statusCode).toBe(200);
    const { totp } = step1.json();
    expect(totp.qr).toMatch(/^data:image\/png;base64,/);
    const pending = cookieFrom(step1, "uk_pending");
    expect(pending).not.toBe("");

    // The secret is stored encrypted and the password only as an Argon2id hash.
    const [stored] = await db.select().from(users).where(eq(users.id, userId));
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored?.totpSecretEnc?.toString("latin1")).not.toContain(totp.secret);
    expect(open(TEST_KEYS.totpKey, stored?.totpSecretEnc ?? Buffer.alloc(0), userId)).toBe(totp.secret);

    const wrong = await enrol(pending, currentTotp(totp.secret, clock) === "000000" ? "111111" : "000000");
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe("TOTP_INVALID");

    const step2 = await enrol(pending, currentTotp(totp.secret, clock));
    expect(step2.statusCode).toBe(200);
    const { recoveryCodes: codes, csrfToken } = step2.json();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[2-9a-z]{5}-[2-9a-z]{5}$/);

    const [u] = await db.select().from(users).where(eq(users.id, userId));
    expect(u?.status).toBe("active");
    expect(u?.totpEnrolledAt).not.toBeNull();
    const rows = await db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, userId));
    expect(rows).toHaveLength(10);
    for (const r of rows) expect(codes.some((c: string) => r.codeHash.includes(c))).toBe(false);
    const [inv] = await db.select().from(invitations).where(eq(invitations.userId, userId));
    expect(inv?.usedAt).not.toBeNull();
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "user.enrolled"), eq(auditEntries.entityId, userId)));
    expect(entry?.userId).toBe(userId);

    // The new session works straight away: this Admin can invite someone.
    const session = cookieFrom(step2, "uk_session");
    const inviteRes = await app.inject({
      method: "POST",
      url: "/api/v1/users/invitations",
      headers: { cookie: session, "x-csrf-token": csrfToken },
      payload: { email: uniqueEmail("next"), displayName: "Next", role: "agent" },
    });
    expect(inviteRes.statusCode).toBe(201);

    // The link is now used up, and the pending cookie can't enrol a second time.
    expect((await accept(token, "kopi-o-kosong-at-7am")).statusCode).toBe(404);
    expect((await enrol(pending, currentTotp(totp.secret, clock))).statusCode).toBe(401);
  });

  test("enrolment needs a genuine, fresh pending cookie", async () => {
    const { token } = await invited();
    const step1 = await accept(token, "teh-tarik-kurang-manis");
    const { totp } = step1.json();
    const pending = cookieFrom(step1, "uk_pending");
    const code = () => currentTotp(totp.secret, clock);

    expect((await enrol("", code())).json().error.code).toBe("ENROLMENT_EXPIRED");
    // Changing the user id inside the cookie breaks its signature.
    const forged = pending.replace(/=([0-9a-f]{4})/, "=ffff");
    expect((await enrol(forged, code())).statusCode).toBe(401);

    const ownClock = fakeClock();
    const ownApp = buildApp({ pool, clock: ownClock, appUrl: "https://uk.test", ...TEST_KEYS });
    ownClock.advance(16 * 60_000);
    const late = await ownApp.inject({
      method: "POST",
      url: "/api/v1/auth/totp/enrol",
      headers: { cookie: pending },
      payload: { code: currentTotp(totp.secret, ownClock) },
    });
    await ownApp.close();
    expect(late.statusCode).toBe(401);
  });

  test("TC-AUTH-004.2 an active user without 2FA is refused everywhere (TOTP_REQUIRED)", async () => {
    const { userId } = await invited("admin");
    await db.update(users).set({ status: "active" }).where(eq(users.id, userId));
    const headers = await sessionFor(db, userId, clock);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/users/invitations",
      headers,
      payload: { email: uniqueEmail("x"), displayName: "X", role: "agent" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("TOTP_REQUIRED");
  });
});
