import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-16 Upload an agreement PDF (FR-DOC-001 to -003, CR-004) against a real PostgreSQL and real files on disk
// (in the system's temp folder).
const url = process.env.DATABASE_URL;

/** A tiny but real PDF: the signature, one empty page, the trailer. */
const pdf = (marker = "x") =>
  Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n` +
      `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\n% ${marker}\ntrailer<</Root 1 0 R>>\n%%EOF\n`,
  );
/** The first bytes of a PNG image: a picture renamed to ".pdf". */
const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
]);

describe.skipIf(!url)("US-16 agreements", () => {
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

  const json = (method: "GET" | "POST" | "DELETE", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  const upload = (tenancyId: string, headers: object, body: Buffer, query = "", type = "application/pdf") =>
    app.inject({
      method: "POST",
      url: `/api/v1/tenancies/${tenancyId}/agreements${query}`,
      headers: { ...(headers as Record<string, string>), "content-type": type },
      payload: body,
    });
  let n = 0;
  const newTenancy = async () => {
    const unitId = (
      await json("POST", "/units", admin, { propertyId, unitNumber: `AG-${++n}-${newId().slice(-4)}` })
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
    adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
    propertyId = (
      await json("POST", "/properties", admin, {
        name: `Agreement Court ${newId().slice(-8)}`,
        address: "Jalan 1",
      })
    ).json().property.id;
    renterId = (
      await json("POST", "/renters", admin, {
        fullName: "Ali bin Abu",
        idType: "nric",
        phone: `011-${String(Date.now()).slice(-8)}`,
      })
    ).json().renter.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-DOC-001 a PDF becomes version 1 with who uploaded it and when; a re-signed copy is version 2", async () => {
    const id = await newTenancy();
    const first = await upload(id, admin, pdf("first"));
    expect(first.statusCode).toBe(201);
    expect(first.json().agreement).toMatchObject({ version: 1, source: "upload", uploadedBy: "wong" });
    clock.advance(60_000);
    const second = await upload(id, admin, pdf("re-signed"), "?source=scan&pageCount=3");
    expect(second.json().agreement).toMatchObject({ version: 2, source: "scan", pageCount: 3 });

    const list = (await json("GET", `/tenancies/${id}/agreements`, admin)).json().agreements;
    expect(list.map((a: { version: number }) => a.version)).toEqual([2, 1]);
    // Version 1 is still there, byte for byte.
    const v1 = await json("GET", `/files/${list[1].fileId}`, admin);
    expect(v1.statusCode).toBe(200);
    expect(v1.rawPayload.equals(pdf("first"))).toBe(true);
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "agreement.uploaded"), eq(auditEntries.entityId, id)));
    expect(entry?.details).toMatchObject({ version: 1, source: "upload" });
  });

  test("TC-DOC-002 a file that isn't a PDF is refused by its content, whatever it is called", async () => {
    const id = await newTenancy();
    const image = await upload(id, admin, png);
    expect([image.statusCode, image.json().error.code]).toEqual([400, "FILE_NOT_PDF"]);
    const program = await upload(id, admin, Buffer.from("MZ\x90\x00 not a pdf at all"));
    expect(program.json().error.code).toBe("FILE_NOT_PDF");
    // Another content type altogether is refused before anything is read.
    const typed = await upload(id, admin, png, "", "image/png");
    expect(typed.statusCode).toBe(415);
    // Over 20 MB: refused while streaming.
    const huge = await upload(id, admin, Buffer.concat([pdf(), Buffer.alloc(20 * 1024 * 1024)]));
    expect([huge.statusCode, huge.json().error.code]).toEqual([413, "PAYLOAD_TOO_LARGE"]);
    expect((await json("GET", `/tenancies/${id}/agreements`, admin)).json().agreements).toEqual([]);
  });

  test("TC-DOC-003 opening an agreement is audited, and it comes sandboxed, never sniffed, never cached", async () => {
    const id = await newTenancy();
    const { fileId } = (await upload(id, admin, pdf())).json().agreement;
    const res = await json("GET", `/files/${fileId}`, admin);
    expect(res.headers).toMatchObject({
      "content-type": "application/pdf",
      // A download: no browser PDF viewer runs it in our origin (security design §4.4).
      "content-disposition": 'attachment; filename="agreement-v1.pdf"',
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
      "cache-control": "no-store", // set on every API response (app.ts)
    });
    const views = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "agreement.viewed"), eq(auditEntries.entityId, id)));
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ userId: adminId, details: { version: 1, fileId } });
  });

  test("TC-ACL-006.7 CR-004 an Agent can't list, upload or open agreements: not found, and audited", async () => {
    const id = await newTenancy();
    const { fileId } = (await upload(id, admin, pdf())).json().agreement;
    const tries = await Promise.all([
      json("GET", `/tenancies/${id}/agreements`, tan),
      upload(id, tan, pdf()),
      json("GET", `/files/${fileId}`, tan),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404, 404]);
    expect((await json("GET", `/tenancies/${id}/agreements`, admin)).json().agreements).toHaveLength(1);
    const denials = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, tanId)));
    expect(denials.length).toBeGreaterThanOrEqual(3);
  });

  test("TC-DOC-004 a deleted tenancy's agreements are gone; an unknown file is not found", async () => {
    const id = await newTenancy();
    const { fileId } = (await upload(id, admin, pdf())).json().agreement;
    expect((await json("DELETE", `/tenancies/${id}`, admin)).statusCode).toBe(204);
    expect((await json("GET", `/files/${fileId}`, admin)).statusCode).toBe(404);
    expect((await json("GET", `/tenancies/${id}/agreements`, admin)).statusCode).toBe(404);
    expect((await upload(id, admin, pdf())).statusCode).toBe(404);
    expect((await json("GET", `/files/${newId()}`, admin)).statusCode).toBe(404);
  });

  test("TC-DOC-005 two uploads at the same moment get versions 1 and 2, never the same number", async () => {
    const id = await newTenancy();
    const both = await Promise.all([upload(id, admin, pdf("a")), upload(id, admin, pdf("b"))]);
    expect(both.map((r) => r.statusCode)).toEqual([201, 201]);
    expect(both.map((r) => r.json().agreement.version).sort()).toEqual([1, 2]);
  });
});
