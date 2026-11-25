import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, unitStatusHistory, units } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";
import { updateOccupancy } from "./occupy.ts";

// US-14 Close, renew and amend tenancies (FR-TEN-006, -008, -009, FR-PROP-004) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-14 close, renew and amend", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-01-15T02:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let tanId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;
  let propertyId: string;
  let renterId: string;

  const call = (method: "GET" | "POST", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  /** Moves the clock to a Malaysian wall-clock time and signs in again (a long jump ends sessions). */
  const at = async (myt: string) => {
    clock.advance(new Date(`${myt}:00+08:00`).getTime() - clock.now().getTime());
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
  };
  let n = 0;
  const newUnit = async () =>
    (await call("POST", "/units", admin, { propertyId, unitNumber: `C-${++n}` })).json().unit.id as string;
  /** A 12-month tenancy at RM 1,800 from 15/01/2027 (today on the starting clock), so the unit is Occupied. */
  const lived = async (extra: object = {}) => {
    const unitId = await newUnit();
    const t = (
      await call("POST", "/tenancies", admin, {
        unitId,
        renterId,
        startDate: "2027-01-15",
        durationMonths: 12,
        monthlyRentSen: 180000,
        ...extra,
      })
    ).json().tenancy;
    return { unitId, t };
  };
  const unitStatus = async (id: string) =>
    (await db.select({ status: units.status }).from(units).where(eq(units.id, id)))[0]?.status;
  type Period = { periodNo: number; dueDate: string; amountSen: number; cancelledAt: string | null };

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

  test("TC-TEN-006.1 US-14 story: move-out 30/09/2027 cancels the months due after it; Vacant on that day", async () => {
    await at("2027-01-15T10:00");
    const { unitId, t } = await lived();
    const res = await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-09-30" });
    expect(res.statusCode).toBe(200);
    const closed = res.json().tenancy;
    expect(closed).toMatchObject({ status: "closed", moveOutDate: "2027-09-30" });
    const cancelled = closed.periods.filter((p: Period) => p.cancelledAt).map((p: Period) => p.dueDate);
    expect(cancelled).toEqual(["2027-10-15", "2027-11-15", "2027-12-15"]);
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "tenancy.closed"), eq(auditEntries.entityId, t.id)));
    expect(entry?.details).toMatchObject({ moveOutDate: "2027-09-30", periodsCancelled: 3 });

    // The renter is still there until the move-out date...
    expect(await unitStatus(unitId)).toBe("occupied");
    await at("2027-09-29T23:59");
    await updateOccupancy({ db, clock });
    expect(await unitStatus(unitId)).toBe("occupied");
    // ...and from 00:00 on that day the nightly job makes the unit Vacant.
    await at("2027-09-30T00:00");
    await updateOccupancy({ db, clock });
    expect(await unitStatus(unitId)).toBe("vacant");
    const history = await db.select().from(unitStatusHistory).where(eq(unitStatusHistory.unitId, unitId));
    expect(history.find((h) => h.fromStatus === "occupied" && h.toStatus === "vacant")).toMatchObject({
      changedBy: null,
      reason: "Renter moved out",
    });
  });

  test("TC-TEN-006.2 a move-out today makes the unit Vacant at once; closing twice or before the start is refused", async () => {
    await at("2027-01-15T10:00");
    const { unitId, t } = await lived();
    await at("2027-03-01T10:00");
    await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-03-01" });
    expect(await unitStatus(unitId)).toBe("vacant");
    const again = await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-03-02" });
    expect([again.statusCode, again.json().error.code]).toEqual([409, "TENANCY_CLOSED"]);

    const other = await lived({ paidUpTo: null });
    const early = await call("POST", `/tenancies/${other.t.id}/close`, admin, { moveOutDate: "2027-01-01" });
    expect(early.json().error.details.fields).toEqual([{ path: "moveOutDate", code: "before_start" }]);
  });

  test("TC-PROP-004.3 Notice Given stays Notice Given every night while the renter still lives there (US-12 bug)", async () => {
    await at("2027-01-15T10:00");
    const { unitId, t } = await lived();
    await call("POST", `/units/${unitId}/status`, admin, {
      status: "notice_given",
      reason: "Leaving end of May",
    });
    await at("2027-04-01T00:00");
    await updateOccupancy({ db, clock });
    expect(await unitStatus(unitId)).toBe("notice_given");
    // When they move out, it settles to Vacant.
    await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-04-01" });
    expect(await unitStatus(unitId)).toBe("vacant");
  });

  test("TC-PROP-004.4 an old move-out doesn't undo a Notice Given set later for the current renter", async () => {
    await at("2027-01-15T10:00");
    const { unitId, t } = await lived({ durationMonths: 3 }); // to 14/04/2027
    await at("2027-04-14T10:00");
    // Left the day before the new renter's move-in (the overlap rule still counts the move-out day itself).
    await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-04-13" });
    expect(await unitStatus(unitId)).toBe("vacant");
    // A new renter moves in; months later they give notice.
    await call("POST", "/tenancies", admin, {
      unitId,
      renterId,
      startDate: "2027-04-14",
      durationMonths: 12,
      monthlyRentSen: 180000,
    });
    expect(await unitStatus(unitId)).toBe("occupied");
    await at("2027-08-01T10:00");
    await call("POST", `/units/${unitId}/status`, admin, { status: "notice_given" });
    await at("2027-08-02T00:00");
    await updateOccupancy({ db, clock });
    expect(await unitStatus(unitId)).toBe("notice_given");
  });

  test("TC-PROP-004.5 a move-out recorded late, dated before a Notice Given, still makes the unit Vacant", async () => {
    await at("2027-01-15T10:00");
    const { unitId, t } = await lived();
    // The renter says they'll leave at the end of December...
    await at("2027-12-05T10:00");
    await call("POST", `/units/${unitId}/status`, admin, { status: "notice_given", reason: "Leaving 31/12" });
    // ...but left on 3 December, and the Admin records it on the 6th.
    await at("2027-12-06T10:00");
    await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-12-03" });
    expect(await unitStatus(unitId)).toBe("vacant");
  });

  test("TC-PROP-004.6 one unit's failure doesn't stop the nightly job; the next run catches it up", async () => {
    await at("2027-01-15T10:00");
    const a = await lived({ startDate: "2027-02-01" });
    const b = await lived({ startDate: "2027-02-01" });
    await at("2027-02-01T00:00");
    // Every unit's transaction fails (as a deadlock would): each is still tried, and named, not just the first.
    const failing = new Proxy(db, {
      get: (target, key, receiver) =>
        key === "transaction"
          ? () => Promise.reject(new Error("deadlock detected"))
          : Reflect.get(target, key, receiver),
    });
    const first = await updateOccupancy({ db: failing, clock });
    const failedUnits = first.failed.map((f) => f.unitId);
    expect(failedUnits).toEqual(expect.arrayContaining([a.unitId, b.unitId]));
    expect(first.failed.every((f) => f.error === "deadlock detected")).toBe(true);
    expect([await unitStatus(a.unitId), await unitStatus(b.unitId)]).toEqual(["vacant", "vacant"]);
    // The next run catches both up.
    const second = await updateOccupancy({ db, clock });
    expect(second.failed).toEqual([]);
    expect([await unitStatus(a.unitId), await unitStatus(b.unitId)]).toEqual(["occupied", "occupied"]);
  });

  test("TC-TEN-008 renewal: starts the day after the end, linked both ways, once; not for a closed tenancy", async () => {
    await at("2027-01-15T10:00");
    const { unitId, t } = await lived();
    const res = await call("POST", `/tenancies/${t.id}/renew`, admin, {
      durationMonths: 12,
      monthlyRentSen: 190000,
    });
    expect(res.statusCode).toBe(201);
    const renewal = res.json().tenancy;
    expect(renewal).toMatchObject({
      startDate: "2028-01-15",
      endDate: "2029-01-14",
      renewedFromId: t.id,
      renterId,
      unitId,
      monthlyRentSen: 190000,
    });
    expect((await call("GET", `/tenancies/${t.id}`, admin)).json().tenancy.renewedById).toBe(renewal.id);
    const twice = await call("POST", `/tenancies/${t.id}/renew`, admin, {
      durationMonths: 6,
      monthlyRentSen: 1,
    });
    expect(twice.json().error.code).toBe("ALREADY_RENEWED");
    // A renewed tenancy can't end early: the renewal would start after the renter left.
    const early = await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-12-01" });
    expect(early.json().error.code).toBe("TENANCY_RENEWED");

    // On the renewal's first day the unit stays Occupied; closing the old one on its end date changes nothing.
    await at("2028-01-15T00:00");
    await updateOccupancy({ db, clock });
    expect(await unitStatus(unitId)).toBe("occupied");
    await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2028-01-14" });
    expect(await unitStatus(unitId)).toBe("occupied");

    await at("2027-01-15T10:00");
    const gone = await lived();
    await call("POST", `/tenancies/${gone.t.id}/close`, admin, { moveOutDate: "2027-01-15" });
    const refused = await call("POST", `/tenancies/${gone.t.id}/renew`, admin, {
      durationMonths: 12,
      monthlyRentSen: 180000,
    });
    expect(refused.json().error.code).toBe("TENANCY_CLOSED");
  });

  test("TC-TEN-008.3 a renewal and a move-out at the same moment: never both", async () => {
    await at("2027-01-15T10:00");
    const { unitId, t } = await lived();
    // Hold the unit's row so the renewal waits inside its transaction, after its first checks; the move-out
    // (a future date, which doesn't touch the unit) then commits in between, the worst case for the renewal.
    const holder = await pool.connect();
    await holder.query("begin");
    await holder.query("select 1 from units where id = $1 for update", [unitId]);
    const renewing = call("POST", `/tenancies/${t.id}/renew`, admin, {
      durationMonths: 12,
      monthlyRentSen: 1,
    });
    await new Promise((r) => setTimeout(r, 200));
    const closing = await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-06-30" });
    await holder.query("commit");
    holder.release();
    const renewal = await renewing;
    expect(closing.statusCode).toBe(200);
    expect([renewal.statusCode, renewal.json().error?.code]).toEqual([409, "TENANCY_CLOSED"]);
  });

  test("TC-TEN-009 rent change from July: earlier months keep RM 1,800; changes in any order stack right", async () => {
    await at("2027-01-15T10:00");
    const { t } = await lived();
    const july = await call("POST", `/tenancies/${t.id}/amendments`, admin, {
      effectivePeriodNo: 7,
      monthlyRentSen: 190000,
      reason: "Agreed increase",
    });
    expect(july.statusCode).toBe(201);
    const amounts = (x: { periods: Period[] }) => x.periods.map((p) => p.amountSen / 100);
    expect(amounts(july.json().tenancy)).toEqual([
      1800, 1800, 1800, 1800, 1800, 1800, 1900, 1900, 1900, 1900, 1900, 1900,
    ]);

    const march = await call("POST", `/tenancies/${t.id}/amendments`, admin, {
      effectivePeriodNo: 3,
      monthlyRentSen: 185000,
    });
    expect(amounts(march.json().tenancy)).toEqual([
      1800, 1800, 1850, 1850, 1850, 1850, 1900, 1900, 1900, 1900, 1900, 1900,
    ]);
    expect(march.json().tenancy.amendments).toEqual([
      expect.objectContaining({
        effectivePeriodNo: 3,
        monthlyRentSen: 185000,
        reason: null,
        createdBy: "wong",
      }),
      expect.objectContaining({ effectivePeriodNo: 7, monthlyRentSen: 190000, reason: "Agreed increase" }),
    ]);

    const same = await call("POST", `/tenancies/${t.id}/amendments`, admin, {
      effectivePeriodNo: 7,
      monthlyRentSen: 1,
    });
    expect(same.json().error.code).toBe("AMENDMENT_EXISTS");
    const beyond = await call("POST", `/tenancies/${t.id}/amendments`, admin, {
      effectivePeriodNo: 13,
      monthlyRentSen: 1,
    });
    expect(beyond.json().error.details.fields).toEqual([{ path: "effectivePeriodNo", code: "outside" }]);
  });

  test("TC-TEN-009.3 months already paid keep their rent; a closed tenancy's rent can't change", async () => {
    await at("2027-01-15T10:00");
    const unitId = await newUnit();
    const existing = (
      await call("POST", "/tenancies", admin, {
        unitId,
        renterId,
        startDate: "2026-09-15",
        durationMonths: 12,
        monthlyRentSen: 180000,
        paidUpTo: "2026-12",
      })
    ).json().tenancy;
    // Months 1–4 (Sep–Dec 2026) were paid before UnitKeeper.
    const back = await call("POST", `/tenancies/${existing.id}/amendments`, admin, {
      effectivePeriodNo: 4,
      monthlyRentSen: 1,
    });
    expect(back.json().error.code).toBe("MONTHS_PAID");
    expect(
      (
        await call("POST", `/tenancies/${existing.id}/amendments`, admin, {
          effectivePeriodNo: 5,
          monthlyRentSen: 190000,
        })
      ).statusCode,
    ).toBe(201);

    const { t } = await lived();
    await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-06-30" });
    const after = await call("POST", `/tenancies/${t.id}/amendments`, admin, {
      effectivePeriodNo: 3,
      monthlyRentSen: 1,
    });
    expect(after.json().error.code).toBe("TENANCY_CLOSED");
  });

  test("TC-ACL-006.4 CR-006 an Agent can't close, renew or change the rent", async () => {
    await at("2027-01-15T10:00");
    const { t } = await lived();
    const tries = await Promise.all([
      call("POST", `/tenancies/${t.id}/close`, tan, { moveOutDate: "2027-06-30" }),
      call("POST", `/tenancies/${t.id}/renew`, tan, { durationMonths: 12, monthlyRentSen: 1 }),
      call("POST", `/tenancies/${t.id}/amendments`, tan, { effectivePeriodNo: 2, monthlyRentSen: 1 }),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404, 404]);
  });
});
