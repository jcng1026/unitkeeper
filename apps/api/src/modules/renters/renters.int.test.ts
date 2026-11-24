import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries } from "../../db/schema/index.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-11 Record a renter (FR-RNT-001 to -004, FR-ACL-004/006, CR-006: Admin-only) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-11 record a renter", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let admin: Record<string, string>;
  let tanId: string;
  let tan: Record<string, string>;

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    admin = await sessionFor(db, adminId, clock);
    tanId = await seedUser(db, "agent", "tan");
    tan = await sessionFor(db, tanId, clock);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const call = (method: "GET" | "POST" | "PATCH", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  /** The test database keeps rows between runs: every renter gets a phone and NRIC nobody else has. */
  const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");
  const fresh = () => {
    const nric = `9001${digits(8)}`;
    const mobile = `1${digits(8)}`;
    return {
      nric,
      mobile,
      body: {
        fullName: `Ali bin Abu ${digits(4)}`,
        idType: "nric",
        idNumber: `${nric.slice(0, 6)}-${nric.slice(6, 8)}-${nric.slice(8)}`,
        phone: `0${mobile.slice(0, 2)}-${mobile.slice(2)}`,
      },
    };
  };
  const auditFor = (action: string, entityId: string) =>
    db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, action), eq(auditEntries.entityId, entityId)));

  test("TC-RNT-001.1 an Admin records a renter; the full ID number is never in the answer; it is audited", async () => {
    const { nric, body } = fresh();
    const res = await call("POST", "/renters", admin, {
      ...body,
      email: "ali@example.com",
      nationality: "Malaysian",
      emergencyName: "Siti",
      emergencyPhone: "019-8765432",
      employer: "",
    });
    expect(res.statusCode).toBe(201);
    const renter = res.json().renter;
    expect(renter).toMatchObject({
      fullName: body.fullName,
      idType: "nric",
      idMasked: `******-**-${nric.slice(-4)}`,
      phone: body.phone,
      email: "ali@example.com",
      employer: null,
    });
    expect(res.body).not.toContain(nric);
    expect(renter).not.toHaveProperty("idNumber");
    expect((await call("GET", `/renters/${renter.id}`, admin)).body).not.toContain(nric);
    expect((await call("GET", `/renters?q=${encodeURIComponent(body.fullName)}`, admin)).body).not.toContain(
      nric,
    );
    expect((await auditFor("renter.created", renter.id))[0]).toMatchObject({ userId: adminId });
  });

  test("TC-RNT-002 an 11-digit NRIC is refused at the field; a passport is kept in capitals", async () => {
    const { body } = fresh();
    const bad = await call("POST", "/renters", admin, { ...body, idNumber: "90010114567" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.fields).toEqual([expect.objectContaining({ path: "idNumber" })]);

    const passport = `a${digits(7)}`;
    const res = await call("POST", "/renters", admin, { ...body, idType: "passport", idNumber: passport });
    expect(res.statusCode).toBe(201);
    expect(res.json().renter.idMasked).toBe(`****${passport.slice(-4)}`);
  });

  test("TC-RNT-003 the same phone (typed differently) or ID warns and lists the match; 'save anyway' saves", async () => {
    const { nric, mobile, body } = fresh();
    const first = (await call("POST", "/renters", admin, body)).json().renter;

    const samePhone = {
      ...fresh().body,
      phone: `+60 ${mobile.slice(0, 2)}-${mobile.slice(2, 5)} ${mobile.slice(5)}`,
    };
    const warned = await call("POST", "/renters", admin, samePhone);
    expect(warned.statusCode).toBe(409);
    expect(warned.json().error).toMatchObject({
      code: "POSSIBLE_DUPLICATE",
      details: {
        matches: [{ id: first.id, fullName: first.fullName, idMasked: first.idMasked, matchedOn: ["phone"] }],
      },
    });
    expect(warned.body).not.toContain(nric);

    const sameId = await call("POST", "/renters", admin, { ...fresh().body, idNumber: nric });
    expect(sameId.json().error.details.matches[0].matchedOn).toEqual(["idNumber"]);

    const anyway = await call("POST", "/renters", admin, { ...samePhone, allowDuplicate: true });
    expect(anyway.statusCode).toBe(201);
    expect((await auditFor("renter.created", anyway.json().renter.id))[0]?.details).toMatchObject({
      duplicateConfirmed: true,
    });
  });

  test("TC-RNT-004 'Show' returns the full NRIC to an Admin, formatted, and every reveal is audited", async () => {
    const { nric, body } = fresh();
    const renter = (await call("POST", "/renters", admin, body)).json().renter;
    const res = await call("POST", `/renters/${renter.id}/reveal-id`, admin);
    expect(res.json()).toEqual({ idNumber: `${nric.slice(0, 6)}-${nric.slice(6, 8)}-${nric.slice(8)}` });
    await call("POST", `/renters/${renter.id}/reveal-id`, admin);
    expect(await auditFor("renter.id_revealed", renter.id)).toHaveLength(2);
  });

  test("editing: changes audited with the ID masked; moving to someone else's phone warns", async () => {
    const a = fresh();
    const b = fresh();
    const renter = (await call("POST", "/renters", admin, a.body)).json().renter;
    const other = (await call("POST", "/renters", admin, b.body)).json().renter;

    // Unchanged phone and ID: no duplicate check, just the edit.
    const newNric = `9101${digits(8)}`;
    const res = await call("PATCH", `/renters/${renter.id}`, admin, {
      ...a.body,
      idNumber: newNric,
      employer: "Maybank",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().renter).toMatchObject({
      employer: "Maybank",
      idMasked: `******-**-${newNric.slice(-4)}`,
    });
    const [updated] = await auditFor("renter.updated", renter.id);
    expect(updated?.details).toMatchObject({
      changes: {
        employer: { from: null, to: "Maybank" },
        idNumber: { from: "(changed)", to: `…${newNric.slice(-4)}` },
      },
    });
    expect(JSON.stringify(updated?.details)).not.toContain(newNric);
    expect(JSON.stringify(updated?.details)).not.toContain(a.nric);

    const clash = await call("PATCH", `/renters/${renter.id}`, admin, {
      ...a.body,
      idNumber: newNric,
      phone: b.body.phone,
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error.details.matches.map((m: { id: string }) => m.id)).toEqual([other.id]);
  });

  test("editing without typing the ID keeps it; switching to passport needs the new number", async () => {
    const { nric, body } = fresh();
    const renter = (await call("POST", "/renters", admin, body)).json().renter;
    const withoutId = { fullName: body.fullName, idType: body.idType, phone: body.phone };
    const kept = await call("PATCH", `/renters/${renter.id}`, admin, {
      ...withoutId,
      idNumber: "",
      nationality: "Malaysian",
    });
    expect(kept.json().renter).toMatchObject({
      nationality: "Malaysian",
      idMasked: `******-**-${nric.slice(-4)}`,
    });
    expect(
      (await call("POST", `/renters/${renter.id}/reveal-id`, admin)).json().idNumber.replace(/-/g, ""),
    ).toBe(nric);

    const noNumber = await call("PATCH", `/renters/${renter.id}`, admin, {
      ...withoutId,
      idType: "passport",
    });
    expect(noNumber.statusCode).toBe(400);
    expect(noNumber.json().error.details.fields).toEqual([{ path: "idNumber", code: "required" }]);
  });

  test("a phone already saved 'anyway' doesn't warn again when only the ID changes", async () => {
    const first = fresh();
    await call("POST", "/renters", admin, first.body);
    const second = { ...fresh().body, phone: first.body.phone };
    const twin = (await call("POST", "/renters", admin, { ...second, allowDuplicate: true })).json().renter;
    const res = await call("PATCH", `/renters/${twin.id}`, admin, {
      ...second,
      idType: "passport",
      idNumber: `P${digits(7)}`,
    });
    expect(res.statusCode).toBe(200);
    // Changing the ID to the first renter's still warns, about the ID only.
    const clash = await call("PATCH", `/renters/${twin.id}`, admin, { ...second, idNumber: first.nric });
    expect(clash.json().error.details.matches.map((m: { matchedOn: string[] }) => m.matchedOn)).toEqual([
      ["idNumber"],
    ]);
  });

  test("the list searches by part of the name (any case, Chinese), phone digits, or the ID's last 4", async () => {
    const { nric, mobile, body } = fresh();
    // A letters-only tag: digits could also match another renter's phone or ID in the shared test database.
    const tag = Array.from({ length: 8 }, () =>
      String.fromCharCode(97 + Math.floor(Math.random() * 26)),
    ).join("");
    const name = `陈美玲 Tan Mei Ling ${tag}`;
    const renter = (await call("POST", "/renters", admin, { ...body, fullName: name })).json().renter;
    const ids = async (q: string) =>
      (await call("GET", `/renters?q=${encodeURIComponent(q)}`, admin))
        .json()
        .renters.map((r: { id: string }) => r.id);

    expect(await ids(tag)).toEqual([renter.id]);
    expect(await ids(`MEI LING ${tag}`)).toEqual([renter.id]);
    expect(await ids(`陈美玲 Tan Mei Ling ${tag}`)).toEqual([renter.id]);
    expect(await ids(mobile.slice(1))).toContain(renter.id); // part of the number, no dashes
    expect(await ids(nric.slice(-4))).toContain(renter.id);
    // A search for renters by an Admin is also part of the one search box.
    const search = await call("GET", `/search?q=${encodeURIComponent(tag)}`, admin);
    expect(search.json().renters.map((r: { id: string }) => r.id)).toEqual([renter.id]);
  });

  test("TC-RNT-001.5 CR-007 a renter without an ID: saved, nothing masked or to reveal; the ID can be added later", async () => {
    const { nric, body } = fresh();
    const noId = { ...body, idNumber: undefined }; // left out of the JSON body
    const res = await call("POST", "/renters", admin, noId);
    expect(res.statusCode).toBe(201);
    const renter = res.json().renter;
    expect(renter).toMatchObject({ idType: null, idMasked: null });
    expect((await call("POST", `/renters/${renter.id}/reveal-id`, admin)).statusCode).toBe(404);
    expect((await auditFor("renter.created", renter.id))[0]?.details).toMatchObject({ idType: null });

    // Editing with the ID box empty keeps "no ID", whatever the type box says.
    const edited = await call("PATCH", `/renters/${renter.id}`, admin, {
      ...noId,
      idType: "passport",
      employer: "Acme",
    });
    expect(edited.json().renter).toMatchObject({ employer: "Acme", idType: null, idMasked: null });

    const added = await call("PATCH", `/renters/${renter.id}`, admin, { ...noId, idNumber: nric });
    expect(added.json().renter.idMasked).toBe(`******-**-${nric.slice(-4)}`);
  });

  test("TC-RNT-003.3 CR-007 a matching ID still warns when one is typed; a renter without an ID matches on phone only", async () => {
    const first = fresh();
    await call("POST", "/renters", admin, first.body);
    // A new renter with nobody's phone and the first one's ID.
    const sameId = await call("POST", "/renters", admin, { ...fresh().body, idNumber: first.nric });
    expect(sameId.statusCode).toBe(409);
    expect(sameId.json().error.details.matches[0].matchedOn).toEqual(["idNumber"]);

    // Without an ID: a fresh phone saves without a warning, even with other renters lacking an ID.
    const noIdA = { ...fresh().body, idNumber: undefined };
    const noIdB = { ...fresh().body, idNumber: undefined };
    expect((await call("POST", "/renters", admin, noIdA)).statusCode).toBe(201);
    expect((await call("POST", "/renters", admin, noIdB)).statusCode).toBe(201);
    // …and the same phone as an existing renter still warns.
    const samePhone = await call("POST", "/renters", admin, { ...noIdB, fullName: "Someone Else" });
    // With what a renter list shows, so the new-tenancy pop-up can pick this renter instead (no ID: none shown).
    expect(samePhone.json().error.details.matches[0]).toMatchObject({
      fullName: noIdB.fullName,
      phone: noIdB.phone,
      idType: null,
      idMasked: null,
      matchedOn: ["phone"],
    });

    // Adding an ID later that someone else has warns too.
    const later = (await call("POST", "/renters", admin, { ...fresh().body, idNumber: undefined })).json()
      .renter;
    const clash = await call("PATCH", `/renters/${later.id}`, admin, {
      fullName: later.fullName,
      idType: "nric",
      phone: later.phone,
      idNumber: first.nric,
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error.details.matches[0].matchedOn).toEqual(["idNumber"]);
  });

  test("TC-RNT-001.7 CR-007 the database refuses an ID number without its type", async () => {
    const { body } = fresh();
    const { id } = (await call("POST", "/renters", admin, body)).json().renter;
    await expect(pool.query("update renters set id_type = null where id = $1", [id])).rejects.toThrow(
      /renters_id_has_type/,
    );
  });

  test("TC-ACL-006 / CR-006 an Agent can't list, add, open, edit or reveal renters, and search has none", async () => {
    const { body } = fresh();
    const renter = (await call("POST", "/renters", admin, body)).json().renter;
    const tries = await Promise.all([
      call("GET", "/renters", tan),
      call("POST", "/renters", tan, fresh().body),
      call("GET", `/renters/${renter.id}`, tan),
      call("PATCH", `/renters/${renter.id}`, tan, body),
      call("POST", `/renters/${renter.id}/reveal-id`, tan),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404, 404, 404, 404]);
    const search = await call("GET", `/search?q=${encodeURIComponent(body.fullName)}`, tan);
    expect(search.statusCode).toBe(200);
    expect(search.json()).not.toHaveProperty("renters");

    const denials = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, tanId)));
    expect(denials.length).toBeGreaterThanOrEqual(5);
  });
});
