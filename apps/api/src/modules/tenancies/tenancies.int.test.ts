import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, unitStatusHistory, units } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";
import { occupyStartedTenancies } from "./occupy.ts";

// US-12 Create a tenancy (FR-TEN-001 to -004, FR-RENT-001/002, FR-PROP-004 and the nightly job) against a real
// PostgreSQL. The clock starts on 10/01/2027 10:00 in Malaysia.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-12 create a tenancy", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-01-10T02:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let tanId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;
  let propertyId: string;
  let renterId: string;

  const call = (method: "GET" | "POST", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  let n = 0;
  const newUnit = async () =>
    (await call("POST", "/units", admin, { propertyId, unitNumber: `B-12-${++n}` })).json().unit.id as string;
  const create = (body: object, who = admin) =>
    call("POST", "/tenancies", who, { renterId, durationMonths: 12, monthlyRentSen: 180000, ...body });
  const unitStatus = async (id: string) =>
    (await db.select({ status: units.status }).from(units).where(eq(units.id, id)))[0]?.status;
  /**
   * Sets the clock to a Malaysian wall-clock time ("2027-01-20T00:00"), then signs in again: a jump of more than
   * 12 hours ends a session (FR-AUTH-006), as it should.
   */
  const at = async (myt: string) => {
    const target = new Date(`${myt}:00+08:00`).getTime();
    clock.advance(target - clock.now().getTime());
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
  };

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
    propertyId = (
      await call("POST", "/properties", admin, {
        name: `Residensi Aman ${newId().slice(-6)}`,
        address: "Jalan 1",
      })
    ).json().property.id;
    const digits = () => String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
    renterId = (
      await call("POST", "/renters", admin, {
        fullName: "Ali bin Abu",
        idType: "nric",
        idNumber: `9001${digits()}`,
        phone: `011-${digits()}`,
      })
    ).json().renter.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-TEN-002 / TC-RENT-001 15/01/2027 for 12 months: ends 14/01/2028, 12 periods on the 15th", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    const res = await create({ unitId, startDate: "2027-01-15" });
    expect(res.statusCode).toBe(201);
    const t = res.json().tenancy;
    expect(t).toMatchObject({
      startDate: "2027-01-15",
      endDate: "2028-01-14",
      status: "upcoming",
      monthlyRentSen: 180000,
      renterName: "Ali bin Abu",
    });
    expect(t.renterIdMasked).toMatch(/^\*{6}-\*{2}-\d{4}$/);
    expect(t.periods.map((p: { dueDate: string }) => p.dueDate)).toEqual(
      Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}-15`),
    );
    expect(t.periods.every((p: { amountSen: number }) => p.amountSen === 180000)).toBe(true);
    // Starts in the future: the unit stays Vacant until then.
    expect(await unitStatus(unitId)).toBe("vacant");
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "tenancy.created"), eq(auditEntries.entityId, t.id)));
    expect(entry?.details).toMatchObject({ unitId, renterId, startDate: "2027-01-15" });
  });

  test("TC-RENT-002 a start on the 31st: month ends, and 29/02 in a leap year", async () => {
    await at("2027-01-10T10:00");
    const jan31 = (
      await create({ unitId: await newUnit(), startDate: "2027-01-31", durationMonths: 5 })
    ).json();
    expect(jan31.tenancy.periods.map((p: { dueDate: string }) => p.dueDate)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
    const leap = (
      await create({ unitId: await newUnit(), startDate: "2028-01-31", durationMonths: 2 })
    ).json();
    expect(leap.tenancy.periods.map((p: { dueDate: string }) => p.dueDate)).toEqual([
      "2028-01-31",
      "2028-02-29",
    ]);
  });

  test("TC-TEN-003 overlapping dates are refused; the day after the end is fine; Unavailable units refuse", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    await create({ unitId, startDate: "2027-01-15" }); // to 14/01/2028
    const clash = await create({ unitId, startDate: "2028-01-01" });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error.code).toBe("TENANCY_OVERLAP");
    expect((await create({ unitId, startDate: "2028-01-15" })).statusCode).toBe(201);

    const closed = await newUnit();
    await call("POST", `/units/${closed}/status`, admin, { status: "unavailable" });
    const refused = await create({ unitId: closed, startDate: "2027-02-01" });
    expect([refused.statusCode, refused.json().error.code]).toEqual([409, "UNIT_UNAVAILABLE"]);
  });

  test("TC-TEN-003.2 two overlapping tenancies saved at the same moment: the database lets only one through", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    const results = await Promise.all([
      create({ unitId, startDate: "2027-02-01" }),
      create({ unitId, startDate: "2027-03-01" }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
  });

  type Period = { dueDate: string; isMigrated: boolean };
  const migrated = (periods: Period[]) => periods.filter((p) => p.isMigrated).map((p) => p.dueDate);

  test("TC-TEN-005.2 US-13 story: started 10/06/2026, paid up to November 2026 (today 20/11/2026)", async () => {
    await at("2026-11-20T10:00");
    const unitId = await newUnit();
    const res = await create({ unitId, startDate: "2026-06-10", paidUpTo: "2026-11" });
    expect(res.statusCode).toBe(201);
    const t = res.json().tenancy;
    expect(migrated(t.periods)).toEqual([
      "2026-06-10",
      "2026-07-10",
      "2026-08-10",
      "2026-09-10",
      "2026-10-10",
      "2026-11-10",
    ]);
    // The first month still to be paid: December (its reminder, from Sprint 4, goes out 03/12/2026).
    expect(t.periods.find((p: Period) => !p.isMigrated).dueDate).toBe("2026-12-10");
    expect(t).toMatchObject({ status: "active", paidUpTo: "2026-11-10" });
    // Already lived in: the unit is Occupied at once, not at the next midnight.
    expect(await unitStatus(unitId)).toBe("occupied");
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "tenancy.created"), eq(auditEntries.entityId, t.id)));
    expect(entry?.details).toMatchObject({ paidUpTo: "2026-11" });
  });

  test("TC-TEN-005.3 US-13 story: started 25/09/2026, paid up to October: the 25/11/2026 month is open", async () => {
    await at("2026-11-20T10:00");
    const t = (await create({ unitId: await newUnit(), startDate: "2026-09-25", paidUpTo: "2026-10" })).json()
      .tenancy;
    expect(migrated(t.periods)).toEqual(["2026-09-25", "2026-10-25"]);
    expect(t.periods[2]).toMatchObject({ dueDate: "2026-11-25", isMigrated: false });
  });

  test("TC-TEN-005.7 'rent paid up to': needed for a past start, refused for a future one, inside the tenancy", async () => {
    await at("2026-11-20T10:00");
    const field = async (body: object) => {
      const res = await create({ unitId: await newUnit(), ...body });
      return res.statusCode === 400 ? res.json().error.details.fields : res.statusCode;
    };
    expect(await field({ startDate: "2026-06-10" })).toEqual([{ path: "paidUpTo", code: "required" }]);
    expect(await field({ startDate: "2026-12-01", paidUpTo: "2026-12" })).toEqual([
      { path: "paidUpTo", code: "not_allowed" },
    ]);
    expect(await field({ startDate: "2026-06-10", paidUpTo: "2026-05" })).toEqual([
      { path: "paidUpTo", code: "outside" },
    ]);
    // "Nothing paid yet" is an answer too: no month is migrated.
    const none = (await create({ unitId: await newUnit(), startDate: "2026-10-01", paidUpTo: null })).json();
    expect(migrated(none.tenancy.periods)).toEqual([]);
    // Just after midnight in Malaysia it is already the 21st, though it is still the 20th in UTC: the 20th is past.
    await at("2026-11-21T00:30");
    expect(await field({ startDate: "2026-11-20" })).toEqual([{ path: "paidUpTo", code: "required" }]);
  });

  test("TC-TEN-003.3 an existing tenancy still can't overlap another on the same unit", async () => {
    await at("2026-11-20T10:00");
    const unitId = await newUnit();
    await create({ unitId, startDate: "2026-06-10", paidUpTo: "2026-11" }); // to 09/06/2027
    const clash = await create({ unitId, startDate: "2027-01-01" });
    expect(clash.json().error.code).toBe("TENANCY_OVERLAP");
  });

  test("TC-PROP-004.1 a tenancy starting today makes the unit Occupied at once, recorded as automatic", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    await call("POST", `/units/${unitId}/status`, admin, { status: "reserved" });
    expect((await create({ unitId, startDate: "2027-01-10" })).json().tenancy.status).toBe("active");
    expect(await unitStatus(unitId)).toBe("occupied");
    const history = await db.select().from(unitStatusHistory).where(eq(unitStatusHistory.unitId, unitId));
    expect(history.find((h) => h.toStatus === "occupied")).toMatchObject({
      fromStatus: "reserved",
      changedBy: null,
      reason: "Tenancy started",
    });
    // The unit page now offers Notice Given, and from there back to Occupied (the tenancy is lived in).
    expect((await call("GET", `/units/${unitId}`, admin)).json().unit.statusOptions).toEqual([
      "notice_given",
    ]);
    await call("POST", `/units/${unitId}/status`, admin, { status: "notice_given" });
    expect((await call("GET", `/units/${unitId}`, admin)).json().unit.statusOptions).toEqual(["occupied"]);
  });

  test("TC-PROP-004 the nightly job: Occupied from 00:00 MYT on the start date, once, not a minute before", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    await create({ unitId, startDate: "2027-01-20" });

    await at("2027-01-19T23:59");
    await occupyStartedTenancies({ db, clock });
    expect(await unitStatus(unitId)).toBe("vacant");

    await at("2027-01-20T00:00");
    await occupyStartedTenancies({ db, clock });
    expect(await unitStatus(unitId)).toBe("occupied");
    // Running again (a retry, or the worker restarting) changes nothing.
    await occupyStartedTenancies({ db, clock });
    const toOccupied = (
      await db.select().from(unitStatusHistory).where(eq(unitStatusHistory.unitId, unitId))
    ).filter((h) => h.toStatus === "occupied");
    expect(toOccupied).toHaveLength(1);
  });

  test("TC-PROP-004.2 the job leaves Unavailable alone: the Admin took the unit off the market on purpose", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    await create({ unitId, startDate: "2027-01-25" });
    await db.update(units).set({ status: "unavailable" }).where(eq(units.id, unitId));
    await at("2027-01-25T00:01");
    await occupyStartedTenancies({ db, clock });
    expect(await unitStatus(unitId)).toBe("unavailable");
  });

  test("TC-RNT-005.1 a renter's and a unit's tenancies list, newest first, ID masked", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    await create({ unitId, startDate: "2027-02-01", durationMonths: 6 });
    await create({ unitId, startDate: "2027-08-01", durationMonths: 6 });
    const forUnit = (await call("GET", `/tenancies?unitId=${unitId}`, admin)).json().tenancies;
    expect(forUnit.map((t: { startDate: string }) => t.startDate)).toEqual(["2027-08-01", "2027-02-01"]);
    const forRenter = await call("GET", `/tenancies?renterId=${renterId}`, admin);
    expect(forRenter.json().tenancies.length).toBeGreaterThanOrEqual(2);
    expect(forRenter.body).not.toMatch(/"idNumber"/);
    expect((await call("GET", "/tenancies", admin)).statusCode).toBe(400);
  });

  test("TC-TEN-001.7 the form is checked; a missing renter or unit is 'not found'", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    for (const body of [
      { unitId, startDate: "2027-02-01", durationMonths: 0 },
      { unitId, startDate: "01/02/2027" },
    ]) {
      expect((await create(body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await create({ unitId, startDate: "2027-02-01", renterId: newId() })).statusCode).toBe(404);
    expect((await create({ unitId: newId(), startDate: "2027-02-01" })).statusCode).toBe(404);
  });

  test("TC-ACL-006.9 CR-006 an Agent can't list, create or open tenancies", async () => {
    await at("2027-01-10T10:00");
    const unitId = await newUnit();
    const t = (await create({ unitId, startDate: "2027-03-01" })).json().tenancy;
    const tries = await Promise.all([
      call("GET", `/tenancies?unitId=${unitId}`, tan),
      create({ unitId, startDate: "2028-06-01" }, tan),
      call("GET", `/tenancies/${t.id}`, tan),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404, 404]);
  });
});
