import { viewingStart } from "@unitkeeper/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, notifications } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedLoginUser, seedUser, sessionFor } from "../../test/helpers.ts";
import { emailsSettled } from "./service.ts";

// PR 4: changing a viewing. US-29 handover, US-30 outcome, US-38 moving an approved viewing (FR-VIEW-005, -006,
// -010, -015, -017; FR-AUTH-011) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

type Headers = Record<string, string>;
type Name = "wong" | "lee" | "tan" | "lim" | "kim";

describe.skipIf(!url)("PR 4 viewing changes", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  // Tuesday 16/03/2027 09:00 in Malaysia.
  const clock = fakeClock(new Date("2027-03-16T01:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  const ids = {} as Record<Name, string>;
  const as = {} as Record<Name, Headers>;
  let propertyId: string;
  // Each test on a day of its own in May, so one test's viewings never overlap another's.
  let day = 0;
  let date = "";
  const at = (time: string) => viewingStart(date, time).toISOString();

  const call = (method: "GET" | "POST" | "PATCH", path: string, who: Headers, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: who, payload });
  let n = 0;
  const unit = async () =>
    (
      await call("POST", "/units", as.wong, { propertyId, unitNumber: `C-${++n}-${newId().slice(-4)}` })
    ).json().unit.id as string;
  const prospect = { name: "Ms Chan Mei", phone: "016-222 3344" };
  const request = (who: Headers, unitId: string, extra: object = {}) =>
    call("POST", "/viewings", who, { unitId, date, startTime: "14:00", durationMin: 30, prospect, ...extra });
  /** An approved viewing: requested by `who`, approved by Wong. */
  const approved = async (who: Name, unitId: string, extra: object = {}) => {
    const v = (await request(as[who], unitId, extra)).json().viewing;
    await call("POST", `/viewings/${v.id}/approve`, as.wong);
    return v.id as string;
  };
  const get = async (id: string, who: Headers = as.wong) =>
    (await call("GET", `/viewings/${id}`, who)).json();
  const told = async (subjectId: string) =>
    (
      await db
        .select({ kind: notifications.kind, userId: notifications.userId, params: notifications.params })
        .from(notifications)
        .where(eq(notifications.subjectId, subjectId))
    ).map((k) => [k.kind, k.userId] as const);

  beforeAll(async () => {
    for (const [name, role] of [
      ["wong", "admin"],
      ["lee", "admin"],
      ["tan", "agent"],
      ["lim", "agent"],
      ["kim", "agent"],
    ] as const) {
      ids[name] = await seedUser(db, role, name);
      as[name] = await sessionFor(db, ids[name], clock);
    }
    propertyId = (
      await call("POST", "/properties", as.wong, {
        name: `Change Court ${newId().slice(-8)}`,
        address: "Jalan 10",
      })
    ).json().property.id;
  });
  beforeEach(() => {
    date = `2027-05-${String(++day).padStart(2, "0")}`;
  });
  afterAll(async () => {
    await emailsSettled();
    await app.close();
    await pool.end();
  });

  test("TC-VIEW-015 US-38: Tan moves 14:00 to 16:00: 14:00 stays approved until the Admin approves 16:00", async () => {
    const original = await approved("tan", await unit());
    const asked = await call("PATCH", `/viewings/${original}`, as.tan, { startTime: "16:00" });
    expect(asked.statusCode).toBe(200);
    const move = asked.json().viewing;
    expect(move).toMatchObject({ status: "requested", replacesId: original, startsAt: at("16:00") });
    expect(move.prospect.name).toBe(prospect.name); // the same prospect
    const before = await get(original);
    expect(before).toMatchObject({
      viewing: { status: "scheduled", startsAt: at("14:00") },
      pendingChangeId: move.id,
    });
    expect(await told(move.id)).toContainEqual(["viewing_move_requested", ids.wong]);

    // One change at a time.
    const again = await call("PATCH", `/viewings/${original}`, as.tan, { startTime: "17:00" });
    expect(again.json().error.code).toBe("CHANGE_PENDING");

    await call("POST", `/viewings/${move.id}/approve`, as.wong);
    expect((await get(original)).viewing).toMatchObject({ status: "cancelled", decisionReason: "replaced" });
    expect((await get(move.id)).viewing.status).toBe("scheduled");
    expect(await told(move.id)).toContainEqual(["viewing_approved", ids.tan]);
  });

  test("TC-VIEW-015.2 a declined move leaves the viewing as it was; an Admin moves one at once", async () => {
    const original = await approved("tan", await unit());
    const move = (await call("PATCH", `/viewings/${original}`, as.tan, { startTime: "16:00" })).json()
      .viewing;
    await call("POST", `/viewings/${move.id}/decline`, as.wong, { reason: "Owner visiting" });
    expect((await get(original)).viewing).toMatchObject({ status: "scheduled", startsAt: at("14:00") });

    const moved = await call("PATCH", `/viewings/${original}`, as.wong, {
      startTime: "15:00",
      durationMin: 45,
    });
    expect(moved.json().viewing).toMatchObject({
      status: "scheduled",
      startsAt: at("15:00"),
      durationMin: 45,
    });
    expect(await told(original)).toContainEqual(["viewing_moved", ids.tan]);
  });

  test("TC-VIEW-015.6 cancelling a viewing withdraws its waiting move, which can't then be approved", async () => {
    const original = await approved("tan", await unit());
    const move = (await call("PATCH", `/viewings/${original}`, as.tan, { startTime: "16:00" })).json()
      .viewing;
    await call("POST", `/viewings/${original}/cancel`, as.tan, {});
    expect((await get(move.id)).viewing).toMatchObject({
      status: "cancelled",
      decisionReason: "original_cancelled",
    });
    expect((await call("POST", `/viewings/${move.id}/approve`, as.wong)).json().error.code).toBe(
      "NOT_A_REQUEST",
    );
  });

  test("TC-VIEW-006 US-29 (CR-006): Tan asks to hand over; the Admin picks Lim when approving; then both are told and Lim sees the prospect", async () => {
    const original = await approved("tan", await unit(), { notes: "Prospect brings a dog" });
    expect((await call("GET", `/viewings/${original}`, as.lim)).statusCode).toBe(404);
    // An Agent only asks: choosing who attends is the Admin's (Agents never see the list of users).
    const choosing = await call("POST", `/viewings/${original}/handover`, as.tan, {
      attendingUserId: ids.lim,
    });
    expect(choosing.json().error.details.fields).toEqual([{ path: "attendingUserId", code: "agent" }]);
    const asked = await call("POST", `/viewings/${original}/handover`, as.tan, { note: "Family matter" });
    const handover = asked.json().viewing;
    expect(handover).toMatchObject({
      status: "requested",
      replacesId: original,
      changeKind: "handover",
      assigned: { id: ids.tan },
      attending: { id: ids.tan },
      // The viewing's own notes are kept; the note for the Admin follows them.
      notes: "Prospect brings a dog\nFamily matter",
    });
    expect(await told(handover.id)).toContainEqual(["viewing_handover_requested", ids.wong]);
    expect((await get(original)).viewing).toMatchObject({ status: "scheduled", attending: { id: ids.tan } });

    // Approving a handover needs the person.
    const without = await call("POST", `/viewings/${handover.id}/approve`, as.wong);
    expect(without.json().error.details.fields).toEqual([{ path: "attendingUserId", code: "required" }]);
    await call("POST", `/viewings/${handover.id}/approve`, as.wong, { attendingUserId: ids.lim });
    expect((await get(handover.id)).viewing).toMatchObject({
      status: "scheduled",
      attending: { id: ids.lim },
    });
    const approvedTold = await told(handover.id);
    expect(approvedTold).toContainEqual(["viewing_approved", ids.tan]);
    expect(approvedTold).toContainEqual(["viewing_approved", ids.lim]);
    const lims = await call("GET", `/viewings/${handover.id}`, as.lim);
    expect(lims.json().viewing.prospect.phone).toBe(prospect.phone);
    const [entry] = await db
      .select({ action: auditEntries.action })
      .from(auditEntries)
      .where(and(eq(auditEntries.entityId, original), eq(auditEntries.action, "viewing.replaced")));
    expect(entry).toBeTruthy();
  });

  test("TC-VIEW-006.2 an Agent who isn't the assigned person can't hand it over; an Admin hands over at once", async () => {
    const original = await approved("tan", await unit());
    expect(
      (await call("POST", `/viewings/${original}/handover`, as.kim, { attendingUserId: ids.kim })).statusCode,
    ).toBe(404);
    // Lim attends Tan's viewing (handed over by an Admin) but isn't assigned: not Lim's to hand on.
    const handed = await call("POST", `/viewings/${original}/handover`, as.wong, {
      attendingUserId: ids.lim,
    });
    expect(handed.json().viewing).toMatchObject({ assigned: { id: ids.tan }, attending: { id: ids.lim } });
    const lim = await call("POST", `/viewings/${original}/handover`, as.lim, { attendingUserId: ids.kim });
    expect(lim.json().error.code).toBe("NOT_ASSIGNED");
    const toldNow = await told(original);
    expect(toldNow).toContainEqual(["viewing_handed_over", ids.tan]);
    expect(toldNow).toContainEqual(["viewing_handed_over", ids.lim]);
  });

  test("TC-VIEW-005 US-30: Lim attended and records 'Completed – Interested'; not before it starts; not Tan", async () => {
    date = "2027-03-16";
    const id = await approved("tan", await unit(), { startTime: "10:00" });
    await call("POST", `/viewings/${id}/handover`, as.wong, { attendingUserId: ids.lim });
    const early = await call("POST", `/viewings/${id}/outcome`, as.lim, { status: "completed_interested" });
    expect(early.json().error.code).toBe("VIEWING_NOT_STARTED");
    clock.advance(90 * 60_000); // 10:30
    try {
      const tan = await call("POST", `/viewings/${id}/outcome`, as.tan, { status: "no_show" });
      expect(tan.json().error.code).toBe("NOT_ATTENDING");
      const res = await call("POST", `/viewings/${id}/outcome`, as.lim, { status: "completed_interested" });
      expect(res.json().viewing.status).toBe("completed_interested");
    } finally {
      clock.advance(-90 * 60_000);
    }
  });

  test("TC-VIEW-005.2 'Converted' tells every Admin (unit and Agent, never the prospect)", async () => {
    date = "2027-03-16";
    const id = await approved("tan", await unit(), { startTime: "11:00" });
    clock.advance(150 * 60_000); // 11:30
    try {
      expect(
        (await call("POST", `/viewings/${id}/outcome`, as.tan, { status: "converted" })).statusCode,
      ).toBe(200);
    } finally {
      clock.advance(-150 * 60_000);
    }
    const rows = await db
      .select({ kind: notifications.kind, userId: notifications.userId, params: notifications.params })
      .from(notifications)
      .where(and(eq(notifications.subjectId, id), eq(notifications.kind, "viewing_converted")));
    // Every active Admin (other test files' Admins are in the database too): at least this file's two.
    expect(rows.map((r) => r.userId)).toEqual(expect.arrayContaining([ids.wong, ids.lee]));
    expect(rows[0]!.params).toMatchObject({ byName: expect.stringMatching(/tan/i) });
    expect(JSON.stringify(rows)).not.toContain("Chan Mei");
  });

  test("TC-VIEW-010 'Duplicate for another unit': same prospect, starting when the first ends", async () => {
    const first = await approved("tan", await unit());
    const other = await unit();
    const res = await call("POST", `/viewings/${first}/duplicate`, as.tan, { unitId: other });
    expect(res.statusCode).toBe(201);
    expect(res.json().viewing).toMatchObject({
      unitId: other,
      status: "requested",
      startsAt: at("14:30"),
      durationMin: 30,
      prospect: { name: prospect.name, phone: prospect.phone },
    });
  });

  test("TC-VIEW-017 an Admin making a unit Reserved with 2 viewings to come: listed, confirmed, flagged; Agents told and still reach it read-only", async () => {
    const unitId = await unit();
    const a = await approved("tan", unitId, { startTime: "10:00" });
    const b = (await request(as.lim, unitId, { startTime: "16:00" })).json().viewing.id;
    const asked = await call("POST", `/units/${unitId}/status`, as.wong, { status: "reserved" });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error.code).toBe("UNIT_HAS_UPCOMING_VIEWINGS");
    expect(asked.json().error.details.viewings.map((v: { id: string }) => v.id)).toEqual([a, b]);

    const done = await call("POST", `/units/${unitId}/status`, as.wong, {
      status: "reserved",
      confirmViewings: true,
    });
    expect(done.statusCode).toBe(200);
    for (const [id, agent] of [
      [a, ids.tan],
      [b, ids.lim],
    ] as const) {
      expect((await get(id)).viewing).toMatchObject({ unitUnavailable: true });
      expect(await told(id)).toContainEqual(["viewing_unit_unavailable", agent]);
    }
    expect((await get(a)).viewing.status).toBe("scheduled"); // flagged, not cancelled
    // Tan still opens the unit (read-only), but it isn't in his list; Kim, with no viewing there, can't.
    expect((await call("GET", `/units/${unitId}`, as.tan)).statusCode).toBe(200);
    const list = (await call("GET", "/units", as.tan)).json().units as { id: string }[];
    expect(list.some((u) => u.id === unitId)).toBe(false);
    expect((await call("GET", `/units/${unitId}`, as.kim)).statusCode).toBe(404);
  });

  test("TC-VIEW-017.4 the unit available again: its viewings lose the 'no longer available' flag", async () => {
    const unitId = await unit();
    const id = await approved("tan", unitId);
    await call("POST", `/units/${unitId}/status`, as.wong, { status: "reserved", confirmViewings: true });
    expect((await get(id)).viewing.unitUnavailable).toBe(true);
    await call("POST", `/units/${unitId}/status`, as.wong, { status: "vacant" });
    expect((await get(id)).viewing.unitUnavailable).toBe(false);
  });

  test("TC-AUTH-011 deactivating an Agent cancels their requests and flags their viewings for reassignment", async () => {
    const kimAgent = await seedUser(db, "agent", "kim2");
    const kim = await sessionFor(db, kimAgent, clock);
    const pending = (await request(kim, await unit())).json().viewing.id;
    const booked = (await request(kim, await unit(), { startTime: "11:00" })).json().viewing.id;
    await call("POST", `/viewings/${booked}/approve`, as.wong);
    expect((await call("POST", `/users/${kimAgent}/deactivate`, as.wong)).statusCode).toBe(200);
    expect((await get(pending)).viewing).toMatchObject({
      status: "cancelled",
      decisionReason: "deactivated",
    });
    expect((await get(booked)).viewing).toMatchObject({ status: "scheduled", needsReassignment: true });
    const home = (await call("GET", "/home", as.wong)).json();
    expect(home.viewingsToReassign.map((v: { id: string }) => v.id)).toContain(booked);

    // The Admin gives it to Lim (assigned and attending): nothing left to reassign.
    const res = await call("POST", `/viewings/${booked}/handover`, as.wong, {
      attendingUserId: ids.lim,
      assignedUserId: ids.lim,
    });
    expect(res.json().viewing).toMatchObject({
      assigned: { id: ids.lim },
      attending: { id: ids.lim },
      needsReassignment: false,
    });
  });

  test("TC-VIEW-006.3 the people list is for Admins only (FR-ACL-002): an Agent gets 404, audited", async () => {
    expect((await call("GET", "/viewings/people", as.tan)).statusCode).toBe(404);
    const res = await call("GET", "/viewings/people", as.wong);
    const people = res.json().people as Record<string, unknown>[];
    expect(people.some((p) => p.id === ids.lim)).toBe(true);
    expect(Object.keys(people[0]!).sort()).toEqual(["id", "name", "role"]);
  });

  test("TC-VIEW-006.7 approving a handover to someone already attending a viewing then warns first (ATTENDING_OVERLAP)", async () => {
    await approved("lim", await unit());
    const original = await approved("tan", await unit());
    const handover = (await call("POST", `/viewings/${original}/handover`, as.tan, {})).json().viewing;
    const warned = await call("POST", `/viewings/${handover.id}/approve`, as.wong, {
      attendingUserId: ids.lim,
    });
    expect(warned.statusCode).toBe(422);
    expect(warned.json().error.details.warnings).toEqual([
      { code: "ATTENDING_OVERLAP", startsAt: at("14:00"), durationMin: 30 },
    ]);
    expect((await get(handover.id)).viewing).toMatchObject({
      status: "requested",
      attending: { id: ids.tan },
    });
    const confirmed = await call("POST", `/viewings/${handover.id}/approve`, as.wong, {
      attendingUserId: ids.lim,
      confirm: true,
    });
    expect(confirmed.statusCode).toBe(200);
    expect((await get(handover.id)).viewing).toMatchObject({
      status: "scheduled",
      attending: { id: ids.lim },
    });
  });

  test("TC-VIEW-017.5 an Agent can't move or hand over a viewing whose unit is no longer available: a clear refusal, not 'not found'", async () => {
    const unitId = await unit();
    const id = await approved("tan", unitId);
    await call("POST", `/units/${unitId}/status`, as.wong, { status: "reserved", confirmViewings: true });
    const before = await db
      .select({ id: auditEntries.id })
      .from(auditEntries)
      .where(eq(auditEntries.action, "access.denied"));
    const move = await call("PATCH", `/viewings/${id}`, as.tan, { startTime: "16:00" });
    expect(move.statusCode).toBe(409);
    expect(move.json().error.code).toBe("UNIT_NOT_AVAILABLE");
    const hand = await call("POST", `/viewings/${id}/handover`, as.tan, {});
    expect(hand.json().error.code).toBe("UNIT_NOT_AVAILABLE");
    const after = await db
      .select({ id: auditEntries.id })
      .from(auditEntries)
      .where(eq(auditEntries.action, "access.denied"));
    expect(after.length).toBe(before.length);
  });

  test("TC-AUTH-011.4 reactivating the Agent: their viewings no longer need reassigning", async () => {
    // A user who has set a password: reactivated, they are active again (not merely invited).
    const { id: agent } = await seedLoginUser(db, "agent");
    const kim = await sessionFor(db, agent, clock);
    const booked = (await request(kim, await unit(), { startTime: "12:00" })).json().viewing.id;
    await call("POST", `/viewings/${booked}/approve`, as.wong);
    await call("POST", `/users/${agent}/deactivate`, as.wong);
    expect((await get(booked)).viewing.needsReassignment).toBe(true);
    await call("POST", `/users/${agent}/reactivate`, as.wong);
    expect((await get(booked)).viewing.needsReassignment).toBe(false);
  });
});
