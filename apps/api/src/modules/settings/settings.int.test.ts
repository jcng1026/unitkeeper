import { DEFAULT_SETTINGS } from "@unitkeeper/shared";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, settings } from "../../db/schema/index.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-34 Settings (FR-SET-001/002) against a real PostgreSQL. Test files run one at a time, and each test puts the
// defaults back, so the other files' daily runs see the defaults.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-34 settings", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-03-16T01:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;

  const call = (method: "GET" | "PATCH", headers: object, payload?: object) =>
    app.inject({ method, url: "/api/v1/settings", headers: headers as Record<string, string>, payload });
  const lastChange = async () => {
    const [row] = await db
      .select({ userId: auditEntries.userId, details: auditEntries.details })
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "settings.changed"), eq(auditEntries.userId, adminId)))
      .orderBy(desc(auditEntries.at));
    return row;
  };

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, await seedUser(db, "agent", "tan"), clock);
  });
  afterEach(async () => {
    await db.delete(settings);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-SET-001 nothing saved yet: the defaults (09:00, 7 days, 60 days, 7 years)", async () => {
    const res = await call("GET", admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({
      runTime: "09:00",
      rentLeadDays: 7,
      renewalLeadDays: 60,
      retentionYears: 7,
    });
  });

  test("TC-SET-002 US-34 story: run time to 08:30 is saved, kept, and recorded in the audit log", async () => {
    const res = await call("PATCH", admin, { runTime: "08:30" });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toEqual({ ...DEFAULT_SETTINGS, runTime: "08:30" });
    expect((await call("GET", admin)).json().settings.runTime).toBe("08:30");
    expect(await lastChange()).toEqual({
      userId: adminId,
      details: { changes: { runTime: { from: "09:00", to: "08:30" } } },
    });

    // Several at once, one entry; the unchanged one isn't listed.
    await call("PATCH", admin, { runTime: "08:30", rentLeadDays: 5, retentionYears: 10 });
    expect((await lastChange())?.details).toEqual({
      changes: { rentLeadDays: { from: 7, to: 5 }, retentionYears: { from: 7, to: 10 } },
    });
  });

  test("TC-SET-002.2 saving the same values again writes no audit entry", async () => {
    await call("PATCH", admin, { renewalLeadDays: 45 });
    const before = await lastChange();
    clock.advance(1000);
    await call("PATCH", admin, { renewalLeadDays: 45 });
    expect(await lastChange()).toEqual(before);
  });

  test("TC-SET-003 out of range, malformed or unknown values are refused, and nothing changes", async () => {
    for (const body of [
      { runTime: "24:00" },
      { runTime: "9:00" },
      { runTime: "09:60" },
      { rentLeadDays: 0 },
      { rentLeadDays: 29 },
      { rentLeadDays: 1.5 },
      { renewalLeadDays: 13 },
      { renewalLeadDays: 181 },
      { retentionYears: 0 },
      { retentionYears: 21 },
      { whatsappStatus: "on" },
    ]) {
      const res = await call("PATCH", admin, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await call("GET", admin)).json().settings).toEqual(DEFAULT_SETTINGS);
  });

  test("TC-SET-005 an Agent can neither read nor change the settings", async () => {
    expect((await call("GET", tan)).statusCode).toBe(404);
    expect((await call("PATCH", tan, { runTime: "06:00" })).statusCode).toBe(404);
    expect((await call("GET", admin)).json().settings.runTime).toBe("09:00");
  });
});
