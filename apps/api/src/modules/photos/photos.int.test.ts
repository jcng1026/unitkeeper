import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-18 Condition photos (FR-DOC-011/012, NFR-PRIV-003, NFR-CMP-002, CR-004) against a real PostgreSQL, real
// image processing (sharp) and real files on disk (in the system's temp folder).
const url = process.env.DATABASE_URL;

/** A photo as a phone takes it: landscape pixels, EXIF saying "turn it upright" and where it was taken. */
const phonePhoto = (width = 3000, height = 2000) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    // Orientation goes through withMetadata: withExif doesn't set it.
    .withMetadata({ orientation: 6 })
    .withExif({
      IFD0: { Make: "Apple", Model: "iPhone 15" },
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "3/1 8/1 0/1",
        GPSLongitudeRef: "E",
        GPSLongitude: "101/1 41/1 0/1",
      },
    })
    .jpeg()
    .toBuffer();
const tinyJpeg = () =>
  sharp({ create: { width: 16, height: 12, channels: 3, background: "#888" } })
    .jpeg()
    .toBuffer();

describe.skipIf(!url)("US-18 condition photos", () => {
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
  const add = (tenancyId: string, headers: object, body: Buffer, kind = "move-in", type = "image/jpeg") =>
    app.inject({
      method: "POST",
      url: `/api/v1/tenancies/${tenancyId}/photo-sets/${kind}/photos`,
      headers: { ...(headers as Record<string, string>), "content-type": type },
      payload: body,
    });
  const file = (fileId: string, headers: object, query = "") =>
    app.inject({
      method: "GET",
      url: `/api/v1/files/${fileId}${query}`,
      headers: headers as Record<string, string>,
    });
  let n = 0;
  const newTenancy = async () => {
    const unitId = (
      await json("POST", "/units", admin, { propertyId, unitNumber: `PH-${++n}-${newId().slice(-4)}` })
    ).json().unit.id;
    return (
      await json("POST", "/tenancies", admin, {
        unitId,
        renterId,
        startDate: "2027-02-01",
        durationMonths: 12,
        monthlyRentSen: 180000,
      })
    ).json().tenancy.id as string;
  };

  beforeAll(async () => {
    const adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
    propertyId = (
      await json("POST", "/properties", admin, {
        name: `Photo Court ${newId().slice(-8)}`,
        address: "Jalan 1",
      })
    ).json().property.id;
    renterId = (
      await json("POST", "/renters", admin, {
        fullName: "Ali bin Abu",
        idType: "nric",
        phone: `012-${String(Date.now()).slice(-8)}`,
      })
    ).json().renter.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-DOC-011 both photo sets are optional: a new tenancy has two empty sets and nothing asks for them", async () => {
    const id = await newTenancy();
    const res = await json("GET", `/tenancies/${id}/photo-sets`, admin);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ moveIn: [], moveOut: [], max: 60 });
  });

  test("TC-DOC-012 a phone photo is stored upright as JPEG ≤ 2048 px with a 320 px thumbnail", async () => {
    const id = await newTenancy();
    const res = await add(id, admin, await phonePhoto());
    expect(res.statusCode).toBe(201);
    // 3000 × 2000 taken sideways (orientation 6): upright it is 2000 × 3000, so 1365 × 2048.
    expect(res.json().photo).toMatchObject({ width: 1365, height: 2048, caption: null });
    const { fileId } = res.json().photo;

    const full = await file(fileId, admin);
    expect(full.statusCode).toBe(200);
    expect(full.headers).toMatchObject({
      "content-type": "image/jpeg",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
      // Photos may be kept a day by this browser only; agreements and every other response stay no-store.
      "cache-control": "private, max-age=86400",
    });
    const meta = await sharp(full.rawPayload).metadata();
    expect(meta).toMatchObject({ format: "jpeg", width: 1365, height: 2048 });
    expect(meta.orientation ?? 1).toBe(1);
    const thumb = await sharp((await file(fileId, admin, "?size=thumb")).rawPayload).metadata();
    expect(Math.max(thumb.width ?? 0, thumb.height ?? 0)).toBe(320);

    // A PNG (a screenshot) is converted too; the sets list it under the right kind.
    const png = await sharp({ create: { width: 40, height: 30, channels: 4, background: "#fff" } })
      .png()
      .toBuffer();
    const fromPng = await add(id, admin, png, "move-out", "image/png");
    expect(fromPng.statusCode).toBe(201);
    expect((await sharp((await file(fromPng.json().photo.fileId, admin)).rawPayload).metadata()).format).toBe(
      "jpeg",
    );
    const sets = (await json("GET", `/tenancies/${id}/photo-sets`, admin)).json();
    expect(sets.moveIn.map((p: { fileId: string }) => p.fileId)).toEqual([fileId]);
    expect(sets.moveOut).toHaveLength(1);
  });

  test("TC-PRIV-003 the location (EXIF GPS) and every other EXIF field are gone from the photo and its thumbnail", async () => {
    const id = await newTenancy();
    const original = await phonePhoto(400, 300);
    // The test photo does carry EXIF: the phone's name and (IFD3) its GPS position.
    expect((await sharp(original).metadata()).exif?.includes(Buffer.from("iPhone 15"))).toBe(true);
    const { fileId } = (await add(id, admin, original)).json().photo;
    for (const query of ["", "?size=thumb"]) {
      const meta = await sharp((await file(fileId, admin, query)).rawPayload).metadata();
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
    }
  });

  test("TC-CMP-002 a HEIC sent as it is gets 415 (the browser converts it to JPEG first, ADR-011)", async () => {
    const id = await newTenancy();
    const res = await add(id, admin, Buffer.from("\0\0\0\x18ftypheic"), "move-in", "image/heic");
    expect(res.statusCode).toBe(415);
    expect(res.json().error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

  test("TC-DOC-012.2 not a photo by its content, or a damaged one: refused, nothing stored", async () => {
    const id = await newTenancy();
    const pdfAsJpeg = await add(id, admin, Buffer.from("%PDF-1.4 not a photo"));
    expect(pdfAsJpeg.statusCode).toBe(400);
    expect(pdfAsJpeg.json().error.code).toBe("FILE_NOT_IMAGE");
    const damaged = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
    expect((await add(id, admin, damaged)).json().error.code).toBe("FILE_NOT_IMAGE");
    expect((await json("GET", `/tenancies/${id}/photo-sets`, admin)).json().moveIn).toEqual([]);
  });

  test("TC-DOC-011.2 a set holds 60 photos; the 61st is refused with PHOTO_LIMIT, the other set still takes photos", async () => {
    const id = await newTenancy();
    const photo = await tinyJpeg();
    for (let i = 0; i < 60; i++) expect((await add(id, admin, photo)).statusCode).toBe(201);
    const over = await add(id, admin, photo);
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe("PHOTO_LIMIT");
    expect((await add(id, admin, photo, "move-out")).statusCode).toBe(201);
    const sets = (await json("GET", `/tenancies/${id}/photo-sets`, admin)).json();
    expect([sets.moveIn.length, sets.moveOut.length]).toEqual([60, 1]);
  });

  test("TC-DOC-011.3 a caption is set, changed and cleared; a removed photo is gone, and both are audited", async () => {
    const id = await newTenancy();
    const { id: photoId, fileId } = (await add(id, admin, await tinyJpeg())).json().photo;
    const named = await json("PATCH", `/photos/${photoId}`, admin, { caption: "  Kitchen " });
    expect(named.json().photo.caption).toBe("Kitchen");
    expect(
      (await json("PATCH", `/photos/${photoId}`, admin, { caption: "" })).json().photo.caption,
    ).toBeNull();
    expect((await json("PATCH", `/photos/${photoId}`, admin, { caption: "x".repeat(101) })).statusCode).toBe(
      400,
    );

    expect((await json("DELETE", `/photos/${photoId}`, admin)).statusCode).toBe(204);
    expect((await file(fileId, admin)).statusCode).toBe(404);
    expect((await json("GET", `/tenancies/${id}/photo-sets`, admin)).json().moveIn).toEqual([]);
    expect((await json("DELETE", `/photos/${photoId}`, admin)).statusCode).toBe(404);
    const actions = (
      await db.select({ action: auditEntries.action }).from(auditEntries).where(eq(auditEntries.entityId, id))
    ).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["photo.added", "photo.updated", "photo.removed"]));
  });

  test("TC-DOC-011.4 a deleted tenancy's photos are gone", async () => {
    const id = await newTenancy();
    const { fileId } = (await add(id, admin, await tinyJpeg())).json().photo;
    expect((await json("DELETE", `/tenancies/${id}`, admin)).statusCode).toBe(204);
    expect((await file(fileId, admin)).statusCode).toBe(404);
    expect((await json("GET", `/tenancies/${id}/photo-sets`, admin)).statusCode).toBe(404);
    expect((await add(id, admin, await tinyJpeg())).statusCode).toBe(404);
  });

  test("TC-ACL-006.8 CR-004 an Agent can't list, add, caption, remove or open condition photos: not found, audited", async () => {
    const id = await newTenancy();
    const { id: photoId, fileId } = (await add(id, admin, await tinyJpeg())).json().photo;
    const tries = await Promise.all([
      json("GET", `/tenancies/${id}/photo-sets`, tan),
      add(id, tan, await tinyJpeg()),
      json("PATCH", `/photos/${photoId}`, tan, { caption: "Kitchen" }),
      json("DELETE", `/photos/${photoId}`, tan),
      file(fileId, tan),
      file(fileId, tan, "?size=thumb"),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404, 404, 404, 404, 404]);
    expect((await json("GET", `/tenancies/${id}/photo-sets`, admin)).json().moveIn).toMatchObject([
      { id: photoId, caption: null },
    ]);
    const denials = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, tanId)));
    expect(denials.length).toBeGreaterThanOrEqual(6);
  });
});
