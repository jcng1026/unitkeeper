import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../app.ts";
import { createDb, createPool } from "../db/client.ts";
import { auditEntries, rentPeriods, unitStatusHistory, units } from "../db/schema/index.ts";
import { newId } from "../lib/security.ts";
import { memoryMailer } from "../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../test/helpers.ts";

// CR-008 Soft delete (SRS §3.2 "Soft-delete any record"): properties, units, renters and tenancies, against a real
// PostgreSQL. A deleted record leaves every list and page; it stays in the database, and the audit log says who
// deleted it. Records something depends on are refused (409) with what to delete first.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("CR-008 soft delete", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-01-15T02:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let tanId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;

  const call = (method: "GET" | "POST" | "DELETE", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");
  const newProperty = async () =>
    (
      await call("POST", "/properties", admin, {
        name: `Delete Test ${newId().slice(-8)}`,
        address: "Jalan 1",
      })
    ).json().property as { id: string; name: string };
  const newUnit = async (propertyId: string, unitNumber = `DEL-${digits(4)}`) =>
    (await call("POST", "/units", admin, { propertyId, unitNumber })).json().unit as { id: string };
  const newRenter = async () =>
    (
      await call("POST", "/renters", admin, {
        fullName: `Ali ${digits(4)}`,
        idType: "nric",
        phone: `011-${digits(8)}`,
      })
    ).json().renter as { id: string };
  /** A 12-month tenancy from `startDate` (default: today on the starting clock, so the unit becomes Occupied). */
  const newTenancy = async (unitId: string, renterId: string, startDate = "2027-01-15") =>
    (
      await call("POST", "/tenancies", admin, {
        unitId,
        renterId,
        startDate,
        durationMonths: 12,
        monthlyRentSen: 180000,
      })
    ).json().tenancy as { id: string; endDate: string };
  const unitStatus = async (id: string) =>
    (await db.select({ status: units.status }).from(units).where(eq(units.id, id)))[0]?.status;
  const auditFor = (action: string, entityId: string) =>
    db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, action), eq(auditEntries.entityId, entityId)));

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-DEL-001 a property is deleted only once its units are; then it's gone, and its name is free again", async () => {
    const property = await newProperty();
    const unit = await newUnit(property.id);
    const refused = await call("DELETE", `/properties/${property.id}`, admin);
    expect([refused.statusCode, refused.json().error.code]).toEqual([409, "PROPERTY_HAS_UNITS"]);

    expect((await call("DELETE", `/units/${unit.id}`, admin)).statusCode).toBe(204);
    expect((await call("DELETE", `/properties/${property.id}`, admin)).statusCode).toBe(204);
    const list = (await call("GET", "/properties", admin)).json().properties as { id: string }[];
    expect(list.some((p) => p.id === property.id)).toBe(false);
    expect((await call("DELETE", `/properties/${property.id}`, admin)).statusCode).toBe(404);
    expect((await auditFor("property.deleted", property.id))[0]).toMatchObject({
      userId: adminId,
      details: { name: property.name },
    });
    // Kept in the database, but no longer in the way of a new property with the same name.
    const again = await call("POST", "/properties", admin, { name: property.name, address: "Jalan 2" });
    expect(again.statusCode).toBe(201);
  });

  test("TC-DEL-002 a unit is deleted only once its tenancies are; its page is gone and its number free again", async () => {
    const property = await newProperty();
    const unit = await newUnit(property.id, "B-12-3");
    const tenancy = await newTenancy(unit.id, (await newRenter()).id, "2027-06-01");
    const refused = await call("DELETE", `/units/${unit.id}`, admin);
    expect([refused.statusCode, refused.json().error.code]).toEqual([409, "UNIT_HAS_TENANCIES"]);

    expect((await call("DELETE", `/tenancies/${tenancy.id}`, admin)).statusCode).toBe(204);
    expect((await call("DELETE", `/units/${unit.id}`, admin)).statusCode).toBe(204);
    expect((await call("GET", `/units/${unit.id}`, admin)).statusCode).toBe(404);
    const listed = (await call("GET", `/units?propertyId=${property.id}`, admin)).json().units as unknown[];
    expect(listed).toEqual([]);
    expect((await auditFor("unit.deleted", unit.id))[0]?.details).toEqual({
      propertyId: property.id,
      unitNumber: "B-12-3",
    });
    expect(
      (await call("POST", "/units", admin, { propertyId: property.id, unitNumber: "B-12-3" })).statusCode,
    ).toBe(201);
  });

  test("TC-DEL-003 deleting the tenancy lived in today makes the unit Vacant; its dates are free again", async () => {
    const unit = await newUnit((await newProperty()).id);
    const renterId = (await newRenter()).id;
    const tenancy = await newTenancy(unit.id, renterId);
    expect(await unitStatus(unit.id)).toBe("occupied");

    expect((await call("DELETE", `/tenancies/${tenancy.id}`, admin)).statusCode).toBe(204);
    expect(await unitStatus(unit.id)).toBe("vacant");
    const history = await db.select().from(unitStatusHistory).where(eq(unitStatusHistory.unitId, unit.id));
    expect(history.find((h) => h.toStatus === "vacant" && h.fromStatus === "occupied")).toMatchObject({
      changedBy: null,
      reason: "Tenancy deleted",
    });
    expect((await call("GET", `/tenancies/${tenancy.id}`, admin)).statusCode).toBe(404);
    expect((await call("GET", `/tenancies?unitId=${unit.id}`, admin)).json().tenancies).toEqual([]);
    // Its months are closed, so nothing reading rent_periods alone (rent lists, reminders) still counts them.
    const open = await db
      .select()
      .from(rentPeriods)
      .where(and(eq(rentPeriods.tenancyId, tenancy.id), isNull(rentPeriods.cancelledAt)));
    expect(open).toEqual([]);
    expect((await auditFor("tenancy.deleted", tenancy.id))[0]?.details).toMatchObject({
      unitId: unit.id,
      renterId,
      startDate: "2027-01-15",
    });
    // The right tenancy can now be entered for the same dates.
    expect(
      (
        await call("POST", "/tenancies", admin, {
          unitId: unit.id,
          renterId,
          startDate: "2027-01-15",
          durationMonths: 12,
          monthlyRentSen: 190000,
        })
      ).statusCode,
    ).toBe(201);
    expect(await unitStatus(unit.id)).toBe("occupied");
  });

  test("TC-DEL-004 deleting a tenancy not lived in today leaves the unit's status alone", async () => {
    const unit = await newUnit((await newProperty()).id);
    const renterId = (await newRenter()).id;
    await call("POST", `/units/${unit.id}/status`, admin, { status: "reserved", reason: "Holding for Ali" });
    const future = await newTenancy(unit.id, renterId, "2027-06-01");
    expect((await call("DELETE", `/tenancies/${future.id}`, admin)).statusCode).toBe(204);
    expect(await unitStatus(unit.id)).toBe("reserved");

    // Occupied with no tenancy lived in (data from before tenancies were recorded): deleting a future one keeps it.
    const other = await newUnit((await newProperty()).id);
    await db.update(units).set({ status: "occupied" }).where(eq(units.id, other.id));
    const later = await newTenancy(other.id, renterId, "2027-06-01");
    expect((await call("DELETE", `/tenancies/${later.id}`, admin)).statusCode).toBe(204);
    expect(await unitStatus(other.id)).toBe("occupied");

    // Lived in, but the Admin set Notice Given: still settled to Vacant when that tenancy is deleted.
    const lived = await newTenancy(unit.id, renterId); // starts today: Reserved becomes Occupied
    expect(await unitStatus(unit.id)).toBe("occupied");
    await call("POST", `/units/${unit.id}/status`, admin, { status: "notice_given", reason: "Leaving" });
    expect((await call("DELETE", `/tenancies/${lived.id}`, admin)).statusCode).toBe(204);
    expect(await unitStatus(unit.id)).toBe("vacant");
  });

  test("TC-DEL-005 a renewed tenancy goes after its renewal; deleting the renewal lets it be renewed again", async () => {
    const unit = await newUnit((await newProperty()).id);
    const first = await newTenancy(unit.id, (await newRenter()).id);
    const renewal = (
      await call("POST", `/tenancies/${first.id}/renew`, admin, {
        durationMonths: 12,
        monthlyRentSen: 190000,
      })
    ).json().tenancy;
    const refused = await call("DELETE", `/tenancies/${first.id}`, admin);
    expect([refused.statusCode, refused.json().error.code]).toEqual([409, "TENANCY_HAS_RENEWAL"]);

    expect((await call("DELETE", `/tenancies/${renewal.id}`, admin)).statusCode).toBe(204);
    // The renewal was not lived in today: the first tenancy's unit stays Occupied.
    expect(await unitStatus(unit.id)).toBe("occupied");
    expect((await call("GET", `/tenancies/${first.id}`, admin)).json().tenancy.renewedById).toBeNull();
    const again = await call("POST", `/tenancies/${first.id}/renew`, admin, {
      durationMonths: 6,
      monthlyRentSen: 195000,
    });
    expect(again.statusCode).toBe(201);
  });

  test("TC-DEL-006 a renter is deleted only with no tenancies; then gone from the list and search", async () => {
    const housed = await newRenter();
    await newTenancy((await newUnit((await newProperty()).id)).id, housed.id, "2027-06-01");
    const refused = await call("DELETE", `/renters/${housed.id}`, admin);
    expect([refused.statusCode, refused.json().error.code]).toEqual([409, "RENTER_HAS_TENANCIES"]);

    const mistake = await newRenter();
    expect((await call("DELETE", `/renters/${mistake.id}`, admin)).statusCode).toBe(204);
    expect((await call("GET", `/renters/${mistake.id}`, admin)).statusCode).toBe(404);
    const all = (await call("GET", "/renters", admin)).json().renters as { id: string }[];
    expect(all.some((r) => r.id === mistake.id)).toBe(false);
    // By id only: no personal data in the audit entry.
    expect((await auditFor("renter.deleted", mistake.id))[0]).toMatchObject({
      userId: adminId,
      details: null,
    });
    // A deleted renter can't be given a tenancy.
    const unit = await newUnit((await newProperty()).id);
    const t = await call("POST", "/tenancies", admin, {
      unitId: unit.id,
      renterId: mistake.id,
      startDate: "2027-06-01",
      durationMonths: 12,
      monthlyRentSen: 180000,
    });
    expect(t.statusCode).toBe(404);
  });

  test("TC-ACL-006.6 CR-008 an Agent can't delete anything; each attempt is audited", async () => {
    const property = await newProperty();
    const unit = await newUnit(property.id);
    const renter = await newRenter();
    const tenancy = await newTenancy(unit.id, renter.id, "2027-06-01");
    const tries = await Promise.all([
      call("DELETE", `/properties/${property.id}`, tan),
      call("DELETE", `/units/${unit.id}`, tan),
      call("DELETE", `/renters/${renter.id}`, tan),
      call("DELETE", `/tenancies/${tenancy.id}`, tan),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404, 404, 404]);
    expect((await call("GET", `/tenancies/${tenancy.id}`, admin)).statusCode).toBe(200);
    const denials = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, tanId)));
    expect(denials.length).toBeGreaterThanOrEqual(4);
  });
});
