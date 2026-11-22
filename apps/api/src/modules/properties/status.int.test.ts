import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, unitStatusHistory, units } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-09 Unit status, manual part (FR-PROP-003/005/009). The automatic changes (a tenancy starting or closing,
// FR-PROP-004) arrive with tenancies in US-12/13.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-09 unit status", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let tanId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;
  let propertyId: string;

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
    propertyId = await newProperty();
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const call = (method: "GET" | "POST" | "PUT", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  let n = 0;
  const newProperty = async () =>
    (
      await call("POST", "/properties", admin, {
        name: `Residensi Aman ${newId().slice(-6)}`,
        address: "Jalan Bukit Bintang",
      })
    ).json().property.id as string;
  const newUnit = async (inProperty = propertyId) =>
    (await call("POST", "/units", admin, { propertyId: inProperty, unitNumber: `B-12-${++n}` })).json().unit;
  const setStatus = (headers: object, id: string, body: object) =>
    call("POST", `/units/${id}/status`, headers, body);
  const history = async (headers: object, id: string) =>
    (await call("GET", `/units/${id}/status-history`, headers)).json().history;

  test("TC-PROP-003.1 a new unit is Vacant, may become Reserved or Unavailable, and its history starts", async () => {
    const unit = await newUnit();
    expect(unit).toMatchObject({ status: "vacant", statusOptions: ["reserved", "unavailable"] });
    expect(await history(admin, unit.id)).toEqual([
      expect.objectContaining({ fromStatus: null, toStatus: "vacant", changedBy: "wong", reason: null }),
    ]);
  });

  test("TC-PROP-005.1 a change records who, when and why; it is audited; the unit offers the way back", async () => {
    const unit = await newUnit();
    clock.advance(60_000);
    const res = await setStatus(admin, unit.id, { status: "reserved", reason: "  Booking fee paid  " });
    expect(res.statusCode).toBe(200);
    expect(res.json().unit).toMatchObject({ status: "reserved", statusOptions: ["vacant"] });
    expect(new Date(res.json().unit.statusChangedAt)).toEqual(clock.now());

    const [latest, created] = await history(admin, unit.id);
    expect(latest).toMatchObject({
      fromStatus: "vacant",
      toStatus: "reserved",
      changedBy: "wong",
      reason: "Booking fee paid",
    });
    expect(new Date(latest.changedAt)).toEqual(clock.now());
    expect(created.toStatus).toBe("vacant");

    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "unit.status_changed"), eq(auditEntries.entityId, unit.id)));
    expect(entry).toMatchObject({
      userId: adminId,
      details: { changes: { status: { from: "vacant", to: "reserved" } }, reason: "Booking fee paid" },
    });

    // Booking fell through: back to Vacant, no reason needed.
    expect((await setStatus(admin, unit.id, { status: "vacant" })).json().unit.status).toBe("vacant");
    expect(await history(admin, unit.id)).toHaveLength(3);
  });

  test("US-09 story: an Occupied unit gets Notice Given with the reason", async () => {
    const unit = await newUnit();
    // No tenancies yet (US-12): put the unit where a started tenancy would have.
    await db.update(units).set({ status: "occupied" }).where(eq(units.id, unit.id));
    expect((await call("GET", `/units/${unit.id}`, admin)).json().unit.statusOptions).toEqual([
      "notice_given",
    ]);

    const res = await setStatus(admin, unit.id, {
      status: "notice_given",
      reason: "Renter leaving end of May",
    });
    expect(res.statusCode).toBe(200);
    expect((await history(admin, unit.id))[0]).toMatchObject({
      fromStatus: "occupied",
      toStatus: "notice_given",
      changedBy: "wong",
      reason: "Renter leaving end of May",
    });
  });

  test("TC-PROP-005.2 moves not in the state diagram are refused and change nothing", async () => {
    const unit = await newUnit();
    for (const status of ["occupied", "notice_given", "vacant"]) {
      const res = await setStatus(admin, unit.id, { status });
      expect(res.statusCode, status).toBe(409);
      expect(res.json().error).toMatchObject({
        code: "STATUS_NOT_ALLOWED",
        details: { from: "vacant", to: status },
      });
    }
    await setStatus(admin, unit.id, { status: "unavailable" });
    // Unavailable only returns to Vacant: not straight to Reserved.
    expect((await setStatus(admin, unit.id, { status: "reserved" })).statusCode).toBe(409);

    const rows = await db.select().from(unitStatusHistory).where(eq(unitStatusHistory.unitId, unit.id));
    expect(rows.map((r) => r.toStatus).sort()).toEqual(["unavailable", "vacant"]);
  });

  test("two people changing the same unit at once: one wins, the other is told it's no longer possible", async () => {
    const unit = await newUnit();
    // Hold the unit's row from another connection so both requests are surely in flight at the same time and
    // both read it after it's let go; without that they'd simply run one after the other.
    const holder = await pool.connect();
    await holder.query("begin");
    await holder.query("select 1 from units where id = $1 for update", [unit.id]);
    const pending = Promise.all([
      setStatus(admin, unit.id, { status: "reserved" }),
      setStatus(admin, unit.id, { status: "unavailable" }),
    ]);
    await new Promise((r) => setTimeout(r, 300));
    await holder.query("commit");
    holder.release();
    const results = await pending;
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await history(admin, unit.id)).toHaveLength(2);
  });

  test("the body is strict: unknown status, long reason or extra fields are refused", async () => {
    const unit = await newUnit();
    for (const body of [
      { status: "sold" },
      { status: "reserved", reason: "x".repeat(201) },
      { status: "reserved", statusChangedAt: "2020-01-01T00:00:00Z" },
      {},
    ]) {
      expect((await setStatus(admin, unit.id, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  test("TC-ACL-004.3 an Agent can't change or read the status, even of a unit they can see (CR-006)", async () => {
    const unit = await newUnit();
    expect((await call("GET", `/units/${unit.id}`, tan)).statusCode).toBe(200);
    expect((await setStatus(tan, unit.id, { status: "reserved" })).statusCode).toBe(404);
    expect((await call("GET", `/units/${unit.id}/status-history`, tan)).statusCode).toBe(404);
    const [row] = await db.select({ status: units.status }).from(units).where(eq(units.id, unit.id));
    expect(row?.status).toBe("vacant");
    // Refused by the permission matrix before the unit is even looked up: audited with the address asked for.
    const denials = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, tanId)));
    const urls = denials.map((d) => (d.details as { url: string }).url);
    expect(urls).toEqual(
      expect.arrayContaining([`/api/v1/units/${unit.id}/status`, `/api/v1/units/${unit.id}/status-history`]),
    );
  });

  test("TC-PROP-009.1 filter by status and property: only matching units", async () => {
    // Its own property: other tests leave Reserved units in the shared one.
    const aman = await newProperty();
    const reserved = await newUnit(aman);
    await newUnit(aman);
    await setStatus(admin, (await newUnit()).id, { status: "reserved" }); // Reserved, but another property
    await setStatus(admin, reserved.id, { status: "reserved" });
    const res = await call("GET", `/units?status=reserved&propertyId=${aman}`, admin);
    expect(res.json().units.map((u: { id: string }) => u.id)).toEqual([reserved.id]);
  });
});
