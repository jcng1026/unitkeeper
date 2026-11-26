import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";
import { emailsSettled } from "../viewings/service.ts";

// US-31 Calendar (FR-CAL-001 to -004) and US-32 prospects in search (FR-SRCH-001/002) against a real PostgreSQL.
// Lists are narrowed to this file's property (other files' rows share the database).
const url = process.env.DATABASE_URL;

type Headers = Record<string, string>;

describe.skipIf(!url)("US-31 calendar, US-32 prospects in search", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  // Tuesday 16/03/2027 09:00 in Malaysia.
  const clock = fakeClock(new Date("2027-03-16T01:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  const ids = {} as Record<"wong" | "tan" | "lim", string>;
  const as = {} as Record<"wong" | "tan" | "lim", Headers>;
  let propertyId = "";
  let unitA = "";
  let unitB = "";
  let tenancyId = "";
  let tansViewing = "";
  let limsViewing = "";
  const range = "from=2027-03-01&to=2027-04-30";

  const call = (method: "GET" | "POST", path: string, who: Headers, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: who, payload });
  const cal = async (who: Headers, extra = "") =>
    (await call("GET", `/calendar?${range}&propertyId=${propertyId}${extra}`, who)).json();

  beforeAll(async () => {
    for (const [name, role] of [
      ["wong", "admin"],
      ["tan", "agent"],
      ["lim", "agent"],
    ] as const) {
      ids[name] = await seedUser(db, role, name);
      as[name] = await sessionFor(db, ids[name], clock);
    }
    propertyId = (
      await call("POST", "/properties", as.wong, {
        name: `Calendar Court ${newId().slice(-8)}`,
        address: "Jalan 11",
      })
    ).json().property.id;
    const unit = async (n: string) =>
      (await call("POST", "/units", as.wong, { propertyId, unitNumber: `${n}-${newId().slice(-4)}` })).json()
        .unit.id as string;
    [unitA, unitB] = [await unit("CA"), await unit("CB")];
    const renterId = (
      await call("POST", "/renters", as.wong, {
        fullName: "Ali bin Calendar",
        idType: "nric",
        phone: `017-${String(Date.now()).slice(-8)}`,
      })
    ).json().renter.id;
    // From 10/04/2026 for 12 months: ends 09/04/2027; March (10/03) is unpaid and overdue on 16/03.
    tenancyId = (
      await call("POST", "/tenancies", as.wong, {
        unitId: unitA,
        renterId,
        startDate: "2026-04-10",
        durationMonths: 12,
        monthlyRentSen: 150000,
        paidUpTo: "2027-02",
      })
    ).json().tenancy.id;
    // Tan's approved viewing of unit B, and Lim's request for it at another time.
    const book = (who: Headers, time: string, name: string, phone: string) =>
      call("POST", "/viewings", who, {
        unitId: unitB,
        date: "2027-03-20",
        startTime: time,
        durationMin: 30,
        prospect: { name, phone },
      });
    tansViewing = (await book(as.tan, "14:00", "陈小明 Chen", "012-777 4321")).json().viewing.id;
    await call("POST", `/viewings/${tansViewing}/approve`, as.wong);
    limsViewing = (await book(as.lim, "16:00", "Lim's Prospect", "013-666 1111")).json().viewing.id;
  });
  afterAll(async () => {
    await emailsSettled();
    await app.close();
    await pool.end();
  });

  test("TC-CAL-003 an Admin sees rent overdue, the renewal and every viewing in the range", async () => {
    const res = await cal(as.wong);
    expect(res.rent).toEqual([
      expect.objectContaining({
        type: "rent_overdue",
        date: "2027-03-10",
        tenancyId,
        unitId: unitA,
        amountSen: 150000,
        daysOverdue: 6,
      }),
    ]);
    expect(res.renewals).toEqual([
      expect.objectContaining({ type: "renewal", date: "2027-04-09", tenancyId }),
    ]);
    expect(res.viewings.map((v: { id: string }) => v.id)).toEqual([tansViewing, limsViewing]);
    expect(res.viewings[0]).toMatchObject({ assigned: { id: ids.tan }, attending: { id: ids.tan } });
  });

  test("TC-CAL-003.2 US-31: filtered by Agent Tan and viewings: only Tan's viewings, no rent or renewals", async () => {
    const res = await cal(as.wong, `&agentId=${ids.tan}&types=viewing`);
    expect(res.viewings.map((v: { id: string }) => v.id)).toEqual([tansViewing]);
    expect(res.rent).toEqual([]);
    expect(res.renewals).toEqual([]);
    const rentOnly = await cal(as.wong, "&types=rent");
    expect([rentOnly.rent.length, rentOnly.renewals.length, rentOnly.viewings.length]).toEqual([1, 0, 0]);
  });

  test("TC-CAL-002 US-31: Agent Tan sees his viewing, Lim's request only as a pending slot, no rent or renewals", async () => {
    const res = await cal(as.tan);
    expect(Object.keys(res).sort()).toEqual(["slots", "viewings"]);
    expect(res.viewings.map((v: { id: string }) => v.id)).toEqual([tansViewing]);
    expect(res.slots).toEqual([
      {
        startsAt: "2027-03-20T08:00:00.000Z",
        durationMin: 30,
        state: "pending",
        unitId: unitB,
        unitNumber: expect.stringMatching(/^CB-/),
        propertyName: expect.stringMatching(/^Calendar Court/),
      },
    ]);
    const text = JSON.stringify(res.slots);
    expect(text).not.toContain("Lim's Prospect");
    expect(text).not.toContain(ids.lim);
    // An Agent's Agent filter is ignored: still only their own.
    expect((await cal(as.tan, `&agentId=${ids.lim}`)).viewings.map((v: { id: string }) => v.id)).toEqual([
      tansViewing,
    ]);
  });

  test("TC-CAL-001 a range over 62 days, or backwards, is refused", async () => {
    expect((await call("GET", "/calendar?from=2027-01-01&to=2027-04-30", as.wong)).statusCode).toBe(400);
    expect((await call("GET", "/calendar?from=2027-04-01&to=2027-03-01", as.wong)).statusCode).toBe(400);
    expect(
      (await call("GET", "/calendar?from=2027-03-01&to=2027-03-31&types=pets", as.wong)).statusCode,
    ).toBe(400);
  });

  test("TC-SRCH-002 US-32: '陈' finds the prospect; so do the phone's digits; an Admin finds any prospect", async () => {
    for (const q of ["陈", "chen", "7774321"]) {
      const res = (await call("GET", `/search?q=${encodeURIComponent(q)}`, as.wong)).json();
      expect(res.prospects.map((p: { viewingId: string }) => p.viewingId)).toContain(tansViewing);
    }
    // A unit-like search with the same digits isn't taken for a phone number.
    const unitLike = (await call("GET", `/search?q=${encodeURIComponent("X-777-4321")}`, as.wong)).json();
    expect(unitLike.prospects).toEqual([]);
    const lims = (await call("GET", `/search?q=${encodeURIComponent("Lim's")}`, as.wong)).json();
    expect(lims.prospects[0]).toMatchObject({ viewingId: limsViewing, phone: "013-666 1111" });
  });

  test("TC-SRCH-002.2 CR-006: an Agent finds only the prospects of their own viewings, and no renters", async () => {
    const tan = (await call("GET", `/search?q=${encodeURIComponent("陈")}`, as.tan)).json();
    expect(tan.prospects.map((p: { viewingId: string }) => p.viewingId)).toEqual([tansViewing]);
    expect(tan).not.toHaveProperty("renters");
    const lim = (await call("GET", `/search?q=${encodeURIComponent("陈")}`, as.lim)).json();
    expect(lim.prospects).toEqual([]);
  });
});
