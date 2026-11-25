import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// CR-009 Units list layout, against a real PostgreSQL: an Admin's rows also say who lives in the unit today and
// when rent is next due; an Agent's rows never carry those fields (CR-006: no renters, no rent).
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("CR-009 units list: renter and next rent due", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-03-16T02:00:00Z")); // 16/03/2027, 10:00 in Malaysia
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let admin: Record<string, string>;
  let tan: Record<string, string>;
  let propertyId: string;
  let renterId: string;

  const call = (method: "GET" | "POST", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  const unit = async (unitNumber: string) =>
    (await call("POST", "/units", admin, { propertyId, unitNumber, askingRentSen: 180000 })).json().unit
      .id as string;
  const tenancy = async (unitId: string, extra: object) =>
    (
      await call("POST", "/tenancies", admin, {
        unitId,
        renterId,
        durationMonths: 12,
        monthlyRentSen: 180000,
        ...extra,
      })
    ).json().tenancy as { id: string; periods: { id: string; dueDate: string }[] };
  type Row = {
    id: string;
    unitNumber: string;
    occupant?: { tenancyId: string; renterName: string | null; moveOutDate: string | null } | null;
    nextDue?: { dueDate: string; amountSen: number } | null;
  };
  const listed = async (headers: object) =>
    ((await call("GET", `/units?propertyId=${propertyId}`, headers)).json().units as Row[]).reduce(
      (byNumber, row) => byNumber.set(row.unitNumber, row),
      new Map<string, Row>(),
    );

  beforeAll(async () => {
    admin = await sessionFor(db, await seedUser(db, "admin", "wong"), clock);
    tan = await sessionFor(db, await seedUser(db, "agent", "tan"), clock);
    propertyId = (
      await call("POST", "/properties", admin, {
        name: `Layout Court ${newId().slice(-8)}`,
        address: "Jalan 9",
      })
    ).json().property.id;
    const digits = () => String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
    renterId = (
      await call("POST", "/renters", admin, {
        fullName: "Ali bin Abu",
        idType: "nric",
        phone: `011-${digits()}`,
      })
    ).json().renter.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-LAY-001 US-21 an Admin's row: the renter living there today and the earliest month still owed", async () => {
    // Moved in 15/01/2027, Jan and Feb paid before UnitKeeper: March (15/03) is unpaid, so it shows, 1 day late.
    const lived = await unit("L-1");
    const t = await tenancy(lived, { startDate: "2027-01-15", paidUpTo: "2027-02" });
    // Starts today: month 1 is due today, and today counts as "next".
    const today = await unit("L-2");
    await tenancy(today, { startDate: "2027-03-16" });
    // Starts next month: nobody lives there yet.
    const later = await unit("L-3");
    await tenancy(later, { startDate: "2027-04-01" });
    const empty = await unit("L-4");

    const rows = await listed(admin);
    expect(rows.get("L-1")).toMatchObject({
      occupant: { tenancyId: t.id, renterName: "Ali bin Abu", moveOutDate: null },
      nextDue: { dueDate: "2027-03-15", amountSen: 180000, paidSen: 0, status: "overdue", daysOverdue: 1 },
    });
    expect(rows.get("L-2")?.nextDue).toEqual({
      dueDate: "2027-03-16",
      amountSen: 180000,
      paidSen: 0,
      status: "due",
      daysOverdue: 0,
    });
    // Once March is paid, April is the one still owed.
    const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
    await call("POST", `/rent-periods/${march.id}/payments`, admin, {
      amountSen: 180000,
      paidOn: "2027-03-16",
      method: "cash",
    });
    expect((await listed(admin)).get("L-1")?.nextDue).toMatchObject({
      dueDate: "2027-04-15",
      status: "upcoming",
    });
    expect(rows.get("L-3")).toMatchObject({ occupant: null, nextDue: null });
    expect(rows.get("L-4")).toMatchObject({ occupant: null, nextDue: null });
    expect(rows.get("L-4")?.id).toBe(empty);
  });

  test("TC-LAY-002 a move-out ahead: still the occupant, with the date; months after it aren't due", async () => {
    const leaving = await unit("L-5");
    const t = await tenancy(leaving, { startDate: "2027-01-15", paidUpTo: "2027-02" });
    await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-04-30" });
    const row = (await listed(admin)).get("L-5");
    expect(row?.occupant).toMatchObject({ tenancyId: t.id, moveOutDate: "2027-04-30" });
    // March is owed first; once it's paid, April (15/04, before the move-out). May onwards were cancelled.
    expect(row?.nextDue?.dueDate).toBe("2027-03-15");
    const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
    await call("POST", `/rent-periods/${march.id}/payments`, admin, {
      amountSen: 180000,
      paidOn: "2027-03-16",
      method: "cash",
    });
    expect((await listed(admin)).get("L-5")?.nextDue?.dueDate).toBe("2027-04-15");
  });

  test("TC-LAY-003 CR-006 an Agent's rows never carry a renter or rent due, not even as null", async () => {
    await unit("L-6"); // vacant: visible to Agents
    const rows = await listed(tan);
    expect(rows.size).toBeGreaterThan(0);
    for (const row of rows.values()) {
      expect(Object.keys(row)).not.toContain("occupant");
      expect(Object.keys(row)).not.toContain("nextDue");
    }
  });
});
