import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-19 Unit photos for viewings (FR-DOC-013, FR-ACL-002, CR-006) against a real PostgreSQL, real image
// processing and real files on disk.
const url = process.env.DATABASE_URL;

const jpeg = () =>
  sharp({ create: { width: 24, height: 16, channels: 3, background: "#7a9" } })
    .jpeg()
    .toBuffer();

describe.skipIf(!url)("US-19 unit photos", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-01-15T02:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let tanId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;
  let propertyId: string;
  let renterId: string;

  const json = (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    headers: object,
    payload?: object,
  ) => app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  const add = async (unitId: string, headers: object, body?: Buffer) =>
    app.inject({
      method: "POST",
      url: `/api/v1/units/${unitId}/photos`,
      headers: { ...(headers as Record<string, string>), "content-type": "image/jpeg" },
      payload: body ?? (await jpeg()),
    });
  const file = (fileId: string, headers: object, query = "") =>
    app.inject({
      method: "GET",
      url: `/api/v1/files/${fileId}${query}`,
      headers: headers as Record<string, string>,
    });
  let n = 0;
  const newUnit = async () =>
    (await json("POST", "/units", admin, { propertyId, unitNumber: `UP-${++n}-${newId().slice(-4)}` })).json()
      .unit.id as string;
  const deniedCount = async () =>
    (
      await db
        .select()
        .from(auditEntries)
        .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, tanId)))
    ).length;

  beforeAll(async () => {
    const adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
    propertyId = (
      await json("POST", "/properties", admin, {
        name: `Unit Photo Court ${newId().slice(-8)}`,
        address: "Jalan 2",
      })
    ).json().property.id;
    renterId = (
      await json("POST", "/renters", admin, {
        fullName: "Siti binti Ali",
        idType: "nric",
        phone: `013-${String(Date.now()).slice(-8)}`,
      })
    ).json().renter.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-DOC-013 an Admin adds unit photos (re-encoded, no EXIF) and captions them; up to 60", async () => {
    const unitId = await newUnit();
    expect((await json("GET", `/units/${unitId}/photos`, admin)).json()).toEqual({ photos: [], max: 60 });
    const res = await add(unitId, admin);
    expect(res.statusCode).toBe(201);
    const { id, fileId } = res.json().photo;
    expect(
      (await json("PATCH", `/photos/${id}`, admin, { caption: "Living room" })).json().photo.caption,
    ).toBe("Living room");
    const served = await file(fileId, admin);
    expect(served.headers["content-type"]).toBe("image/jpeg");
    expect((await sharp(served.rawPayload).metadata()).exif).toBeUndefined();
    expect((await json("GET", `/units/${unitId}/photos`, admin)).json().photos).toMatchObject([
      { id, caption: "Living room" },
    ]);
    // Audited against the unit.
    const added = await db
      .select({ action: auditEntries.action })
      .from(auditEntries)
      .where(and(eq(auditEntries.entityType, "unit"), eq(auditEntries.entityId, unitId)));
    expect(added.map((a) => a.action)).toEqual(expect.arrayContaining(["photo.added", "photo.updated"]));

    // The 61st is refused.
    for (let i = 1; i < 60; i++) expect((await add(unitId, admin)).statusCode).toBe(201);
    expect((await add(unitId, admin)).json().error.code).toBe("PHOTO_LIMIT");
  });

  test("TC-ACL-002.6 CR-006 an Agent sees an available unit's photos (list, photo, thumbnail) but can't change them", async () => {
    const unitId = await newUnit(); // Vacant: available
    const { id, fileId } = (await add(unitId, admin)).json().photo;
    expect((await json("GET", `/units/${unitId}/photos`, tan)).json().photos).toMatchObject([{ id, fileId }]);
    expect((await file(fileId, tan)).statusCode).toBe(200);
    expect((await file(fileId, tan, "?size=thumb")).statusCode).toBe(200);

    const before = await deniedCount();
    const tries = await Promise.all([
      add(unitId, tan),
      json("PATCH", `/photos/${id}`, tan, { caption: "Mine" }),
      json("DELETE", `/photos/${id}`, tan),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404, 404]);
    expect(await deniedCount()).toBe(before + 3);
    expect((await json("GET", `/units/${unitId}/photos`, admin)).json().photos).toMatchObject([
      { id, caption: null },
    ]);
  });

  test("TC-ACL-002.7 an unavailable unit's photos are not found for an Agent (list and file), and recorded", async () => {
    const unitId = await newUnit();
    const { fileId } = (await add(unitId, admin)).json().photo;
    expect((await json("POST", `/units/${unitId}/status`, admin, { status: "reserved" })).statusCode).toBe(
      200,
    );
    const before = await deniedCount();
    expect((await json("GET", `/units/${unitId}/photos`, tan)).statusCode).toBe(404);
    expect((await file(fileId, tan)).statusCode).toBe(404);
    expect((await file(fileId, tan, "?size=thumb")).statusCode).toBe(404);
    expect(await deniedCount()).toBe(before + 3);
    // The Admin still sees them.
    expect((await file(fileId, admin)).statusCode).toBe(200);
  });

  test("TC-ACL-002.8 CR-004 an Agent never gets condition photos or agreements, even of an available unit", async () => {
    const unitId = await newUnit();
    const tenancyId = (
      await json("POST", "/tenancies", admin, {
        unitId,
        renterId,
        startDate: "2027-06-01", // a future tenancy: the unit stays Vacant, so the Agent can see the unit
        durationMonths: 12,
        monthlyRentSen: 150000,
      })
    ).json().tenancy.id;
    const condition = (
      await app.inject({
        method: "POST",
        url: `/api/v1/tenancies/${tenancyId}/photo-sets/move-in/photos`,
        headers: { ...admin, "content-type": "image/jpeg" },
        payload: await jpeg(),
      })
    ).json().photo;
    expect((await json("GET", `/units/${unitId}`, tan)).statusCode).toBe(200);
    const before = await deniedCount();
    expect((await file(condition.fileId, tan)).statusCode).toBe(404);
    expect((await file(condition.fileId, tan, "?size=thumb")).statusCode).toBe(404);
    // And the unit's own photo list holds only unit photos.
    expect((await json("GET", `/units/${unitId}/photos`, tan)).json().photos).toEqual([]);
    expect(await deniedCount()).toBe(before + 2);
  });

  test("TC-ACL-002.11 FR-ACL-004 a removed photo is just 'not found' for an Agent: no refusal is recorded", async () => {
    const unitId = await newUnit();
    const { id, fileId } = (await add(unitId, admin)).json().photo;
    expect((await json("DELETE", `/photos/${id}`, admin)).statusCode).toBe(204);
    const before = await deniedCount();
    expect((await file(fileId, tan, "?size=thumb")).statusCode).toBe(404);
    expect(await deniedCount()).toBe(before);
    // A made-up id is still a refusal worth recording.
    expect((await file(newId(), tan)).statusCode).toBe(404);
    expect(await deniedCount()).toBe(before + 1);
  });

  test("TC-DOC-013.2 a deleted unit's photos are gone; a removed photo is not found", async () => {
    const unitId = await newUnit();
    const first = (await add(unitId, admin)).json().photo;
    const second = (await add(unitId, admin)).json().photo;
    expect((await json("DELETE", `/photos/${first.id}`, admin)).statusCode).toBe(204);
    expect((await file(first.fileId, admin)).statusCode).toBe(404);
    expect((await json("DELETE", `/units/${unitId}`, admin)).statusCode).toBe(204);
    expect((await file(second.fileId, admin)).statusCode).toBe(404);
    expect((await json("GET", `/units/${unitId}/photos`, admin)).statusCode).toBe(404);
    expect((await add(unitId, admin)).statusCode).toBe(404);
  });
});
