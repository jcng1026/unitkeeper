import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, units } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-08 as changed by CR-006: an Agent sees available units (Vacant, Notice Given) and nothing else
// (FR-ACL-001/002/004/005, FR-PROP-009, FR-SRCH-001/002), against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-08 an Agent sees only available units", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let admin: Record<string, string>;
  let tanId: string;
  let tan: Record<string, string>;
  // Names get a suffix: the test database keeps rows between runs.
  const suffix = newId().slice(-6);
  const ids = { aman: "", indah: "", vacant: "", notice: "", occupied: "", reserved: "", indah1: "" };

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const call = (method: "GET" | "POST" | "PATCH", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  const numbers = (res: { json(): { units: { unitNumber: string }[] } }) =>
    res.json().units.map((u) => u.unitNumber);
  const prop = async (name: string) =>
    (await call("POST", "/properties", admin, { name, address: "Jalan 1" })).json().property.id as string;
  const unit = async (propertyId: string, unitNumber: string, extra: object = {}) =>
    (await call("POST", "/units", admin, { propertyId, unitNumber, ...extra })).json().unit.id as string;
  /** Tenancies arrive in US-12: put units straight into the status a tenancy would have given them. */
  const setStatus = (id: string, status: "occupied" | "notice_given" | "reserved") =>
    db.update(units).set({ status }).where(eq(units.id, id));

  beforeAll(async () => {
    admin = await sessionFor(db, await seedUser(db, "admin", "wong"), clock);
    tanId = await seedUser(db, "agent", "tan");
    tan = await sessionFor(db, tanId, clock);
    ids.aman = await prop(`Residensi Aman ${suffix}`);
    ids.indah = await prop(`阳光公寓 ${suffix}`);
    ids.vacant = await unit(ids.aman, "B-12-3", {
      notes: "Owner's spare key with the guard",
      askingRentSen: 180000,
    });
    ids.notice = await unit(ids.aman, "C-05-1");
    ids.occupied = await unit(ids.aman, "D-01-1");
    ids.reserved = await unit(ids.aman, "E-02-2");
    ids.indah1 = await unit(ids.indah, "A-1");
    await setStatus(ids.notice, "notice_given");
    await setStatus(ids.occupied, "occupied");
    await setStatus(ids.reserved, "reserved");
    await setStatus(ids.indah1, "reserved");
  });

  test("TC-ACL-002.1 the units list shows an Agent Vacant and Notice Given units only; no filter widens it", async () => {
    expect(numbers(await call("GET", `/units?propertyId=${ids.aman}`, tan))).toEqual(["B-12-3", "C-05-1"]);
    expect(numbers(await call("GET", `/units?propertyId=${ids.aman}`, admin))).toEqual([
      "B-12-3",
      "C-05-1",
      "D-01-1",
      "E-02-2",
    ]);
    expect(numbers(await call("GET", `/units?propertyId=${ids.aman}&status=occupied`, tan))).toEqual([]);
    // The filters of the assignment era are gone, and unknown filters are refused rather than ignored.
    expect((await call("GET", `/units?needsAssignment=true`, admin)).statusCode).toBe(400);
  });

  test("an Agent's properties are those with available units, counted as available units", async () => {
    const theirs = (await call("GET", "/properties", tan)).json().properties as {
      id: string;
      unitCount: number;
    }[];
    expect(theirs.filter((p) => p.id === ids.aman || p.id === ids.indah)).toEqual([
      expect.objectContaining({ id: ids.aman, unitCount: 2 }),
    ]);
  });

  test("an Agent sees details and asking rent, but not the Admin's notes, and can't change status", async () => {
    const forTan = (await call("GET", `/units/${ids.vacant}`, tan)).json().unit;
    expect(forTan).toMatchObject({
      unitNumber: "B-12-3",
      askingRentSen: 180000,
      status: "vacant",
      statusOptions: [],
    });
    expect(forTan).not.toHaveProperty("notes");
    expect((await call("GET", `/units?propertyId=${ids.aman}`, tan)).json().units[0]).not.toHaveProperty(
      "notes",
    );
    expect(
      (await call("GET", `/search?q=${encodeURIComponent(`aman ${suffix}`)}`, tan)).json().units[0],
    ).not.toHaveProperty("notes");

    const forAdmin = (await call("GET", `/units/${ids.vacant}`, admin)).json().unit;
    expect(forAdmin).toMatchObject({
      notes: "Owner's spare key with the guard",
      statusOptions: ["reserved", "unavailable"],
    });
  });

  test("TC-ACL-004 an unavailable unit's link: the same 'not found' as a unit that doesn't exist, and audited", async () => {
    const other = await call("GET", `/units/${ids.occupied}`, tan);
    const missing = await call("GET", `/units/${newId()}`, tan);
    expect([other.statusCode, missing.statusCode]).toEqual([404, 404]);
    expect(other.json()).toEqual(missing.json());

    const [denied] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.entityId, ids.occupied)));
    expect(denied).toMatchObject({ userId: tanId, entityType: "unit" });
  });

  test("TC-ACL-005 a unit that stops being available disappears on the Agent's very next request", async () => {
    const id = await unit(ids.indah, `F-${suffix}`);
    expect((await call("GET", `/units/${id}`, tan)).statusCode).toBe(200);
    await call("POST", `/units/${id}/status`, admin, { status: "reserved" });
    expect((await call("GET", `/units/${id}`, tan)).statusCode).toBe(404);
  });

  test("an Agent can't edit units, change status, read status history, add units or change properties", async () => {
    const tries = [
      call("PATCH", `/units/${ids.vacant}`, tan, { unitNumber: "B-12-3", bedrooms: 3 }),
      call("POST", `/units/${ids.vacant}/status`, tan, { status: "reserved" }),
      call("GET", `/units/${ids.vacant}/status-history`, tan),
      call("POST", "/units", tan, { propertyId: ids.aman, unitNumber: "Z-9" }),
      call("PATCH", `/properties/${ids.aman}`, tan, { name: "x", address: "y" }),
    ];
    expect((await Promise.all(tries)).map((r) => r.statusCode)).toEqual([404, 404, 404, 404, 404]);
    const [row] = await db.select().from(units).where(eq(units.id, ids.vacant));
    expect(row).toMatchObject({ status: "vacant", bedrooms: null });
  });

  test("TC-PROP-009.2 filters: at least N bedrooms / bathrooms, asking rent range; blanks never match", async () => {
    const p = await prop(`Filter Court ${suffix}`);
    await unit(p, "1", { bedrooms: 1, bathrooms: 1, askingRentSen: 120000 });
    await unit(p, "2", { bedrooms: 3, bathrooms: 2, askingRentSen: 180000 });
    await unit(p, "3", { bedrooms: 4, bathrooms: 3, askingRentSen: 250000 });
    await unit(p, "4"); // nothing recorded
    const list = async (query: string) => numbers(await call("GET", `/units?propertyId=${p}&${query}`, tan));

    expect(await list("minBedrooms=3")).toEqual(["2", "3"]);
    expect(await list("minBathrooms=2&minBedrooms=4")).toEqual(["3"]);
    expect(await list("minRentSen=150000&maxRentSen=200000")).toEqual(["2"]);
    expect(await list("maxRentSen=180000")).toEqual(["1", "2"]);
    expect(await list("minBedrooms=0")).toEqual(["1", "2", "3"]);
    expect((await call("GET", `/units?minBedrooms=two`, tan)).statusCode).toBe(400);
    expect((await call("GET", `/units?minRentSen=-1`, tan)).statusCode).toBe(400);
  });

  test("TC-SRCH-001 search finds available units by number or property name; an Agent never finds others", async () => {
    expect(numbers(await call("GET", "/search?q=D-01", tan))).toEqual([]);
    expect(numbers(await call("GET", "/search?q=d-01", admin))).toContain("D-01-1");
    expect(numbers(await call("GET", `/search?q=${encodeURIComponent(`aman ${suffix}`)}`, tan))).toEqual([
      "B-12-3",
      "C-05-1",
    ]);
  });

  test("TC-SRCH-002 search ignores case for Latin text, matches Chinese, and treats % literally", async () => {
    expect(
      numbers(await call("GET", `/search?q=${encodeURIComponent(`阳光公寓 ${suffix}`)}`, admin)),
    ).toContain("A-1");
    expect(
      numbers(await call("GET", `/search?q=${encodeURIComponent(`RESIDENSI AMAN ${suffix}`)}`, admin)),
    ).toEqual(["B-12-3", "C-05-1", "D-01-1", "E-02-2"]);
    expect(numbers(await call("GET", "/search?q=%25", admin))).toEqual([]);
    expect((await call("GET", "/search?q=", admin)).statusCode).toBe(400);
  });
});
