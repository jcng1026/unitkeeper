import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-06 Set up properties and units (FR-PROP-001/002/003, FR-AUD-001) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-06 set up properties and units", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let admin: Record<string, string>;
  let agent: Record<string, string>;

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    admin = await sessionFor(db, adminId, clock);
    agent = await sessionFor(db, await seedUser(db, "agent", "tan"), clock);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const call = (method: "GET" | "POST" | "PATCH", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  /** Property names are unique, and the test database keeps rows between runs: give each one a suffix. */
  const uniqueName = (base: string) => `${base} ${newId().slice(-6)}`;
  const newProperty = async (name = uniqueName("Residensi Aman")) =>
    (await call("POST", "/properties", admin, { name, address: "Jalan Bukit Bintang" })).json().property;
  const lastAudit = async (action: string, entityId: string) =>
    (
      await db
        .select()
        .from(auditEntries)
        .where(and(eq(auditEntries.action, action), eq(auditEntries.entityId, entityId)))
    ).at(-1);

  test("TC-PROP-001.1 an Admin adds a property; its name must be new (any case); it is audited", async () => {
    const name = uniqueName("Residensi Aman");
    const res = await call("POST", "/properties", admin, {
      name,
      address: "Jalan Bukit Bintang",
      postcode: "55100",
      city: "Kuala Lumpur",
      state: "W.P. Kuala Lumpur",
    });
    expect(res.statusCode).toBe(201);
    const property = res.json().property;
    expect(property).toMatchObject({ name, postcode: "55100", state: "W.P. Kuala Lumpur" });
    expect((await lastAudit("property.created", property.id))?.userId).toBe(adminId);

    const again = await call("POST", "/properties", admin, {
      name: name.toUpperCase(),
      address: "Elsewhere",
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("PROPERTY_EXISTS");

    const listed = (await call("GET", "/properties", admin)).json().properties;
    expect(listed.find((p: { id: string }) => p.id === property.id)).toMatchObject({ unitCount: 0 });
  });

  test("TC-PROP-001.2 a postcode has 5 digits and the state comes from the list; blank optional fields are fine", async () => {
    const bad = await call("POST", "/properties", admin, {
      name: uniqueName("Bad"),
      address: "x",
      postcode: "5510",
      state: "Atlantis",
    });
    expect(bad.statusCode).toBe(400);
    const fields = bad
      .json()
      .error.details.fields.map((f: { path: string }) => f.path)
      .sort();
    expect(fields).toEqual(["postcode", "state"]);

    // An empty form field means "not filled in".
    const blank = await call("POST", "/properties", admin, {
      name: uniqueName("Blank"),
      address: "Jalan 1",
      postcode: "",
      city: "",
    });
    expect(blank.statusCode).toBe(201);
    expect(blank.json().property).toMatchObject({ postcode: null, city: null });
  });

  test("TC-PROP-002.1 a unit with only its number saves, and starts as Vacant", async () => {
    const property = await newProperty();
    const res = await call("POST", "/units", admin, { propertyId: property.id, unitNumber: "B-12-3" });
    expect(res.statusCode).toBe(201);
    expect(res.json().unit).toMatchObject({
      propertyName: property.name,
      unitNumber: "B-12-3",
      status: "vacant",
      bedrooms: null,
      askingRentSen: null,
    });
    expect(await lastAudit("unit.created", res.json().unit.id)).toBeDefined();
  });

  test("TC-PROP-002.2 a unit number is unique within its property (any case), not across properties", async () => {
    const aman = await newProperty();
    const indah = await newProperty(uniqueName("Taman Indah"));
    await call("POST", "/units", admin, { propertyId: aman.id, unitNumber: "B-12-3" });

    const dup = await call("POST", "/units", admin, { propertyId: aman.id, unitNumber: "b-12-3" });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("UNIT_NUMBER_TAKEN");

    expect(
      (await call("POST", "/units", admin, { propertyId: indah.id, unitNumber: "B-12-3" })).statusCode,
    ).toBe(201);
    expect((await call("POST", "/units", admin, { propertyId: newId(), unitNumber: "A-1" })).statusCode).toBe(
      404,
    );
  });

  test("all unit details save; status can't be set on create (strict body)", async () => {
    const property = await newProperty();
    const full = {
      propertyId: property.id,
      unitNumber: "C-5-1",
      floor: "5",
      type: "condo",
      bedrooms: 3,
      bathrooms: 2,
      builtUpSqft: 1100,
      furnishing: "partly",
      askingRentSen: 180000,
      notes: "Corner unit",
    };
    const res = await call("POST", "/units", admin, full);
    expect(res.statusCode).toBe(201);
    expect(res.json().unit).toMatchObject(full);

    const sneaky = await call("POST", "/units", admin, {
      propertyId: property.id,
      unitNumber: "C-5-2",
      status: "occupied",
    });
    expect(sneaky.statusCode).toBe(400);
  });

  test("FR-AUD-001 editing records only the fields that changed, with before and after", async () => {
    const property = await newProperty();
    const unit = (
      await call("POST", "/units", admin, {
        propertyId: property.id,
        unitNumber: "D-1",
        askingRentSen: 180000,
      })
    ).json().unit;
    const res = await call("PATCH", `/units/${unit.id}`, admin, {
      unitNumber: "D-1",
      askingRentSen: 190000,
      bedrooms: 2,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().unit).toMatchObject({ askingRentSen: 190000, bedrooms: 2 });
    expect((await lastAudit("unit.updated", unit.id))?.details).toEqual({
      changes: { askingRentSen: { from: 180000, to: 190000 }, bedrooms: { from: null, to: 2 } },
    });

    // Renaming into a number that already exists there is refused too.
    await call("POST", "/units", admin, { propertyId: property.id, unitNumber: "D-2" });
    const clash = await call("PATCH", `/units/${unit.id}`, admin, { unitNumber: "d-2" });
    expect(clash.json().error.code).toBe("UNIT_NUMBER_TAKEN");
  });

  test("editing a property is audited the same way", async () => {
    const property = await newProperty();
    const res = await call("PATCH", `/properties/${property.id}`, admin, {
      name: property.name,
      address: "Jalan Baru",
      city: "Petaling Jaya",
    });
    expect(res.json().property).toMatchObject({ address: "Jalan Baru", city: "Petaling Jaya" });
    expect((await lastAudit("property.updated", property.id))?.details).toEqual({
      changes: {
        address: { from: "Jalan Bukit Bintang", to: "Jalan Baru" },
        city: { from: null, to: "Petaling Jaya" },
      },
    });
  });

  test("FR-PROP-009 units list in natural order, filtered by property and status", async () => {
    const property = await newProperty();
    for (const unitNumber of ["B-12-1", "B-2-1", "A-10", "a-9"]) {
      await call("POST", "/units", admin, { propertyId: property.id, unitNumber });
    }
    const list = (await call("GET", `/units?propertyId=${property.id}`, admin)).json().units;
    // Numbers compared as numbers, letters ignoring case: 9 before 10, 2 before 12.
    expect(list.map((u: { unitNumber: string }) => u.unitNumber)).toEqual(["a-9", "A-10", "B-2-1", "B-12-1"]);
    expect(
      (await call("GET", `/units?propertyId=${property.id}&status=occupied`, admin)).json().units,
    ).toEqual([]);
    expect((await call("GET", "/units?status=sold", admin)).statusCode).toBe(400);
  });

  test("Agents can't create or edit properties or units (404, like a page that doesn't exist)", async () => {
    const property = await newProperty();
    expect(
      (await call("POST", "/properties", agent, { name: uniqueName("X"), address: "x" })).statusCode,
    ).toBe(404);
    expect(
      (await call("POST", "/units", agent, { propertyId: property.id, unitNumber: "Z-1" })).statusCode,
    ).toBe(404);
  });
});
