import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-08 Agent sees only assigned units (FR-ACL-001/002/004/005, FR-SRCH-001/002) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-08 an Agent sees only their assigned units", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let admin: Record<string, string>;
  let tanId: string;
  let tan: Record<string, string>;
  // Two properties; Tan is assigned to B-12-3 only. Names get a suffix: the test database keeps rows.
  const suffix = newId().slice(-6);
  const ids = { aman: "", indah: "", b123: "", c051: "", indah1: "" };

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const call = (
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    headers: object,
    payload?: object,
  ) => app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  const numbers = (res: { json(): { units: { unitNumber: string }[] } }) =>
    res.json().units.map((u) => u.unitNumber);

  beforeAll(async () => {
    admin = await sessionFor(db, await seedUser(db, "admin", "wong"), clock);
    tanId = await seedUser(db, "agent", "tan");
    tan = await sessionFor(db, tanId, clock);
    const prop = async (name: string) =>
      (await call("POST", "/properties", admin, { name, address: "Jalan 1" })).json().property.id as string;
    const unit = async (propertyId: string, unitNumber: string) =>
      (await call("POST", "/units", admin, { propertyId, unitNumber })).json().unit.id as string;
    ids.aman = await prop(`Residensi Aman ${suffix}`);
    ids.indah = await prop(`阳光公寓 ${suffix}`);
    ids.b123 = await unit(ids.aman, "B-12-3");
    ids.c051 = await unit(ids.aman, "C-05-1");
    ids.indah1 = await unit(ids.indah, "A-1");
    await call("PUT", `/units/${ids.b123}/assignments/${tanId}`, admin);
  });

  test("TC-ACL-002.1 the units list shows an Agent only their units, and no filter widens it", async () => {
    expect(numbers(await call("GET", `/units?propertyId=${ids.aman}`, tan))).toEqual(["B-12-3"]);
    expect(numbers(await call("GET", `/units?propertyId=${ids.aman}`, admin))).toEqual(["B-12-3", "C-05-1"]);
    // Filters only ever narrow what the Agent may see.
    expect(numbers(await call("GET", `/units?propertyId=${ids.aman}&needsAssignment=true`, tan))).toEqual([]);
    const someoneElse = await seedUser(db, "agent", "lim");
    expect(numbers(await call("GET", `/units?agentId=${someoneElse}`, tan))).toEqual([]);
  });

  test("an Agent's properties are only those holding their units, counted as their units", async () => {
    const mine = (await call("GET", "/properties", tan)).json().properties as {
      id: string;
      unitCount: number;
    }[];
    const ours = mine.filter((p) => p.id === ids.aman || p.id === ids.indah);
    expect(ours).toEqual([expect.objectContaining({ id: ids.aman, unitCount: 1 })]);
  });

  test("TC-ACL-004 another unit's link: the same 'not found' as a unit that doesn't exist, and it is audited", async () => {
    const other = await call("GET", `/units/${ids.c051}`, tan);
    const missing = await call("GET", `/units/${newId()}`, tan);
    expect([other.statusCode, missing.statusCode]).toEqual([404, 404]);
    expect(other.json()).toEqual(missing.json());

    const [denied] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.entityId, ids.c051)));
    expect(denied).toMatchObject({ userId: tanId, entityType: "unit" });

    // Editing it is refused the same way.
    expect(
      (await call("PATCH", `/units/${ids.c051}`, tan, { unitNumber: "C-05-1", notes: "x" })).statusCode,
    ).toBe(404);
  });

  test("TC-ACL-005 removing the assignment takes effect on the Agent's very next request", async () => {
    const lim = await seedUser(db, "agent", "lim");
    const limSession = await sessionFor(db, lim, clock);
    await call("PUT", `/units/${ids.indah1}/assignments/${lim}`, admin);
    expect((await call("GET", `/units/${ids.indah1}`, limSession)).statusCode).toBe(200);

    await call("DELETE", `/units/${ids.indah1}/assignments/${lim}`, admin);
    expect((await call("GET", `/units/${ids.indah1}`, limSession)).statusCode).toBe(404);
  });

  test("an Agent may edit their own unit's details, but not create units, change properties or assign", async () => {
    const res = await call("PATCH", `/units/${ids.b123}`, tan, { unitNumber: "B-12-3", bedrooms: 3 });
    expect(res.statusCode).toBe(200);
    expect(res.json().unit.bedrooms).toBe(3);

    expect((await call("POST", "/units", tan, { propertyId: ids.aman, unitNumber: "Z-9" })).statusCode).toBe(
      404,
    );
    expect(
      (await call("PATCH", `/properties/${ids.aman}`, tan, { name: "x", address: "y" })).statusCode,
    ).toBe(404);
    expect((await call("PUT", `/units/${ids.c051}/assignments/${tanId}`, tan)).statusCode).toBe(404);
  });

  test("TC-SRCH-001 search finds units by number or property name, only within the Agent's units", async () => {
    // US-08: Tan searching "C-05" must not find C-05-1.
    expect(numbers(await call("GET", "/search?q=C-05", tan))).toEqual([]);
    expect(numbers(await call("GET", "/search?q=c-05", admin))).toContain("C-05-1");
    expect(numbers(await call("GET", `/search?q=${encodeURIComponent(`aman ${suffix}`)}`, tan))).toEqual([
      "B-12-3",
    ]);
  });

  test("TC-SRCH-002 search ignores case for Latin text, matches Chinese, and treats % literally", async () => {
    expect(
      numbers(await call("GET", `/search?q=${encodeURIComponent(`阳光公寓 ${suffix}`)}`, admin)),
    ).toEqual(["A-1"]);
    expect(
      numbers(await call("GET", `/search?q=${encodeURIComponent(`RESIDENSI AMAN ${suffix}`)}`, admin)),
    ).toEqual(["B-12-3", "C-05-1"]);
    // "%" is a wildcard in SQL LIKE; here it must mean the character itself.
    expect(numbers(await call("GET", "/search?q=%25", admin))).toEqual([]);
    expect((await call("GET", "/search?q=", admin)).statusCode).toBe(400);
  });
});
