import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";
import { adminHome } from "./service.ts";

// US-33 Home (FR-DASH-001/002, FR-TEN-007) against a real PostgreSQL. The lists are narrowed to this file's
// tenancies (other files' rows share the database); unit counts are checked by how much they change.
const url = process.env.DATABASE_URL;

type Month = { id: string; dueDate: string };

describe.skipIf(!url)("US-33 Home", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  // 20/03/2027 10:00 in Malaysia.
  const clock = fakeClock(new Date("2027-03-20T02:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  const deps = { db, clock };
  let admin: Record<string, string>;
  let agent: Record<string, string>;
  let propertyId: string;
  const renterNames = { owing: `Ali Owing ${newId().slice(-6)}`, gone: `Siti Gone ${newId().slice(-6)}` };
  const renterIds: Record<string, string> = {};

  const call = (method: "GET" | "POST", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  let n = 0;
  const unit = async (status?: string) => {
    const id = (
      await call("POST", "/units", admin, { propertyId, unitNumber: `H-${++n}-${newId().slice(-4)}` })
    ).json().unit.id as string;
    if (status) await call("POST", `/units/${id}/status`, admin, { status, reason: "test" });
    return id;
  };
  const tenancy = async (renter: string, extra: object = {}) =>
    (
      await call("POST", "/tenancies", admin, {
        unitId: await unit(),
        renterId: renterIds[renter],
        startDate: "2027-02-15",
        durationMonths: 12,
        monthlyRentSen: 180000,
        paidUpTo: "2027-02",
        ...extra,
      })
    ).json().tenancy as { id: string; periods: Month[] };

  beforeAll(async () => {
    const adminId = await seedUser(db, "admin", "wong");
    admin = await sessionFor(db, adminId, clock);
    agent = await sessionFor(db, await seedUser(db, "agent", "tan"), clock);
    propertyId = (
      await call("POST", "/properties", admin, {
        name: `Home Court ${newId().slice(-8)}`,
        address: "Jalan 7",
      })
    ).json().property.id;
    for (const [key, fullName] of Object.entries(renterNames)) {
      // No ID number (CR-007); the form still sends its ID type.
      renterIds[key] = (
        await call("POST", "/renters", admin, {
          fullName,
          idType: "nric",
          phone: `016-${String(Date.now() + n++).slice(-8)}`,
        })
      ).json().renter.id;
    }
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-DASH-002 Admin: rent overdue and due soon, oldest first, with the renter; ended-not-closed tenancies", async () => {
    // March (15/03) unpaid: 5 days overdue on 20/03; April is not due within 7 days yet.
    const owing = await tenancy("owing");
    // Moved out on 16/03, the day after March was due, unpaid: still owed, so still on Home (and in the digest).
    const gone = await tenancy("gone");
    await call("POST", `/tenancies/${gone.id}/close`, admin, { moveOutDate: "2027-03-16" });
    // Ended 14/03/2027, February paid, nobody closed it: a decision to make (FR-TEN-007).
    const ended = await tenancy("owing", { startDate: "2026-03-15", paidUpTo: "2027-02" });
    // Ended the same day but renewed: nothing to decide.
    const renewed = await tenancy("owing", { startDate: "2026-03-15", paidUpTo: "2027-02" });
    await call("POST", `/tenancies/${renewed.id}/renew`, admin, {
      durationMonths: 12,
      monthlyRentSen: 180000,
      paidUpTo: "2027-03",
    });

    const home = await adminHome(deps, { tenancyIds: [owing.id, gone.id, ended.id, renewed.id] });
    expect(home.today).toBe("2027-03-20");
    expect(
      home.rent.items.map((r) => [r.tenancyId, r.dueDate, r.daysOverdue, r.amountSen, r.renterName]),
    ).toEqual([
      // Same due date: by unit number (owing's unit was added first).
      [owing.id, "2027-03-15", 5, 180000, renterNames.owing],
      [gone.id, "2027-03-15", 5, 180000, renterNames.gone],
    ]);
    expect(home.ended.items.map((t) => [t.tenancyId, t.endDate, t.renterName])).toEqual([
      [ended.id, "2027-03-14", renterNames.owing],
    ]);
  });

  test("TC-DASH-002.2 units by status, as GET /home gives them to an Admin", async () => {
    const before = (await call("GET", "/home", admin)).json();
    expect(before.role).toBe("admin");
    await unit("reserved");
    await unit();
    const after = (await call("GET", "/home", admin)).json();
    expect(after.units.reserved - before.units.reserved).toBe(1);
    expect(after.units.vacant - before.units.vacant).toBe(1);
    expect(typeof after.deliveryProblems).toBe("number");
    expect(after.rent).toHaveProperty("total");
    expect(after.ended).toHaveProperty("total");
  });

  test("TC-ACL-008 CR-006 an Agent's Home: available units only, never rent, tenancies or renters", async () => {
    const before = (await call("GET", "/home", agent)).json();
    await unit(); // vacant
    await unit("reserved"); // not available: not counted
    const res = await call("GET", "/home", agent);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(["available", "role", "today", "viewings"]);
    expect(body.role).toBe("agent");
    expect(body.available.vacant - before.available.vacant).toBe(1);
    expect(body.available.noticeGiven - before.available.noticeGiven).toBe(0);
    const text = res.body;
    for (const word of [renterNames.owing, renterNames.gone, "renter", "rent", "tenanc", "amountSen"]) {
      expect(text).not.toContain(word);
    }
  });

  test("TC-DASH-003 signed out: no Home", async () => {
    expect((await call("GET", "/home", {})).statusCode).toBe(401);
  });
});
