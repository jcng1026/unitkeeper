import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-07 Assign agents (FR-PROP-006/007/009, FR-AUTH-011) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-07 assign agents", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock();
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let admin: Record<string, string>;
  afterAll(async () => {
    await app.close();
    await pool.end();
  });
  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    admin = await sessionFor(db, adminId, clock);
  });

  type Json = Record<string, unknown>;
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  /** A property with these units; names get a suffix because the test database keeps rows between runs. */
  async function propertyWith(...unitNumbers: string[]) {
    const property = (
      await call("POST", "/properties", admin, {
        name: `Residensi Aman ${newId().slice(-6)}`,
        address: "Jalan 1",
      })
    ).json().property;
    const ids: string[] = [];
    for (const unitNumber of unitNumbers) {
      ids.push((await call("POST", "/units", admin, { propertyId: property.id, unitNumber })).json().unit.id);
    }
    return { propertyId: property.id as string, unitIds: ids };
  }
  const unitsOf = async (propertyId: string, extra = "") =>
    (await call("GET", `/units?propertyId=${propertyId}${extra}`, admin)).json().units as Json[];
  const numbers = (list: Json[]) => list.map((u) => u.unitNumber);
  const lastAudit = async (action: string, entityId: string) =>
    (
      await db
        .select()
        .from(auditEntries)
        .where(and(eq(auditEntries.action, action), eq(auditEntries.entityId, entityId)))
    ).at(-1);

  test("TC-PROP-006.1 assign an Agent to a unit; it shows on the unit and is audited; twice is still once", async () => {
    const tan = await seedUser(db, "agent", "tan");
    const { unitIds } = await propertyWith("B-12-3");
    const unitId = unitIds[0] ?? "";

    const res = await call("PUT", `/units/${unitId}/assignments/${tan}`, admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().unit.agents).toEqual([{ id: tan, displayName: "tan" }]);
    expect((await lastAudit("unit.assigned", unitId))?.details).toEqual({ agentId: tan });

    await call("PUT", `/units/${unitId}/assignments/${tan}`, admin);
    expect((await call("GET", `/units/${unitId}`, admin)).json().unit.agents).toHaveLength(1);
  });

  test("several Agents per unit are allowed; only Agents (not Admins, not deactivated) can be assigned", async () => {
    const tan = await seedUser(db, "agent", "tan");
    const lim = await seedUser(db, "agent", "lim");
    const { unitIds } = await propertyWith("C-1");
    const unitId = unitIds[0] ?? "";
    await call("PUT", `/units/${unitId}/assignments/${tan}`, admin);
    await call("PUT", `/units/${unitId}/assignments/${lim}`, admin);
    expect(
      (await call("GET", `/units/${unitId}`, admin)).json().unit.agents.map((a: Json) => a.displayName),
    ).toEqual(["lim", "tan"]);

    const otherAdmin = await seedUser(db, "admin", "chen");
    const res = await call("PUT", `/units/${unitId}/assignments/${otherAdmin}`, admin);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("NOT_AN_AGENT");

    const gone = await seedUser(db, "agent", "gone");
    await call("POST", `/users/${gone}/deactivate`, admin);
    expect((await call("PUT", `/units/${unitId}/assignments/${gone}`, admin)).json().error.code).toBe(
      "NOT_AN_AGENT",
    );
    expect((await call("PUT", `/units/${newId()}/assignments/${tan}`, admin)).statusCode).toBe(404);
  });

  test("TC-PROP-006.2 'assign all' covers today's units only; a unit added later is not auto-assigned", async () => {
    const tan = await seedUser(db, "agent", "tan");
    const { propertyId } = await propertyWith("A-1", "A-2", "A-3");

    const res = await call("POST", `/properties/${propertyId}/assign-all`, admin, { agentId: tan });
    expect(res.json()).toEqual({ unitsAssigned: 3 });
    expect((await lastAudit("property.assigned_all", propertyId))?.details).toEqual({
      agentId: tan,
      unitsAssigned: 3,
      unitsInProperty: 3,
    });

    await call("POST", "/units", admin, { propertyId, unitNumber: "A-4" });
    expect(numbers(await unitsOf(propertyId, `&agentId=${tan}`))).toEqual(["A-1", "A-2", "A-3"]);
    expect(numbers(await unitsOf(propertyId, "&needsAssignment=true"))).toEqual(["A-4"]);

    // Running it again only adds what's missing.
    expect(
      (await call("POST", `/properties/${propertyId}/assign-all`, admin, { agentId: tan })).json(),
    ).toEqual({
      unitsAssigned: 1,
    });
  });

  test("TC-PROP-007 a unit nobody is assigned to is on 'Needs assignment'; unassigning puts it back", async () => {
    const tan = await seedUser(db, "agent", "tan");
    const { propertyId, unitIds } = await propertyWith("D-1", "D-2");
    const d1 = unitIds[0] ?? "";
    await call("PUT", `/units/${d1}/assignments/${tan}`, admin);
    expect(numbers(await unitsOf(propertyId, "&needsAssignment=true"))).toEqual(["D-2"]);

    const res = await call("DELETE", `/units/${d1}/assignments/${tan}`, admin);
    expect(res.json().unit.agents).toEqual([]);
    expect((await lastAudit("unit.unassigned", d1))?.details).toEqual({ agentId: tan });
    expect(numbers(await unitsOf(propertyId, "&needsAssignment=true"))).toEqual(["D-1", "D-2"]);
  });

  test("TC-AUTH-011 deactivating an Agent removes their assignments, so their units need assignment again", async () => {
    const tan = await seedUser(db, "agent", "tan");
    const { propertyId } = await propertyWith("E-1", "E-2", "E-3", "E-4");
    await call("POST", `/properties/${propertyId}/assign-all`, admin, { agentId: tan });
    expect(await unitsOf(propertyId, "&needsAssignment=true")).toEqual([]);

    await call("POST", `/users/${tan}/deactivate`, admin);
    expect(numbers(await unitsOf(propertyId, "&needsAssignment=true"))).toEqual(["E-1", "E-2", "E-3", "E-4"]);
    expect((await lastAudit("user.deactivated", tan))?.details).toMatchObject({ unitsUnassigned: 4 });

    // Reactivating doesn't bring them back: by then the units may have someone new.
    await call("POST", `/users/${tan}/reactivate`, admin);
    expect(await unitsOf(propertyId, `&agentId=${tan}`)).toEqual([]);
  });

  test("only Admins assign (Agents get 404); a bad filter value is refused", async () => {
    const tanId = await seedUser(db, "agent", "tan");
    const tan = await sessionFor(db, tanId, clock);
    const { propertyId, unitIds } = await propertyWith("F-1");
    expect((await call("PUT", `/units/${unitIds[0]}/assignments/${tanId}`, tan)).statusCode).toBe(404);
    expect(
      (await call("POST", `/properties/${propertyId}/assign-all`, tan, { agentId: tanId })).statusCode,
    ).toBe(404);
    expect((await call("GET", "/units?needsAssignment=yes", admin)).statusCode).toBe(400);
  });
});
