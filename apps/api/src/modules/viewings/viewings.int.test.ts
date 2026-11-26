import { and, desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, notifications, users, viewings } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { viewingStart } from "@unitkeeper/shared";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";
import { digestFor, sendPendingEmails } from "../reminders/run.ts";
import { emailsSettled, expireRequests, remindTodaysViewings } from "./service.ts";

// US-27 Book a viewing, US-38 Approve viewing requests, US-28 the three scenarios (FR-VIEW-001 to -004, -008,
// -009, -012 to -014, -016; FR-ACL-003; FR-NOT-007) against a real PostgreSQL, mail kept in memory.
const url = process.env.DATABASE_URL;

type Headers = Record<string, string>;

describe.skipIf(!url)("US-27/38/28 viewings", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  // Tuesday 16/03/2027 09:00 in Malaysia.
  const clock = fakeClock(new Date("2027-03-16T01:00:00Z"));
  const mailer = memoryMailer();
  const app = buildApp({ pool, clock, mailer, appUrl: "https://uk.test", ...TEST_OPTIONS });
  const deps = { db, clock, mailer, appUrl: "https://uk.test" };
  const ids: Record<"wong" | "lee" | "tan" | "lim", string> = { wong: "", lee: "", tan: "", lim: "" };
  const as: Record<keyof typeof ids, Headers> = { wong: {}, lee: {}, tan: {}, lim: {} };
  let propertyId: string;
  // Each test books on a day of its own in April, so one test's viewings never overlap another's.
  let day = 0;
  let date = "";
  const at = (time: string) => viewingStart(date, time).toISOString();

  const call = (method: "GET" | "POST", path: string, who: Headers, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: who, payload });
  let n = 0;
  const unit = async (status?: string) => {
    const id = (
      await call("POST", "/units", as.wong, { propertyId, unitNumber: `V-${++n}-${newId().slice(-4)}` })
    ).json().unit.id as string;
    if (status) await call("POST", `/units/${id}/status`, as.wong, { status, reason: "test" });
    return id;
  };
  const prospect = { name: "Mr Wong Kah Lok", phone: "012-888 1234" };
  const book = (who: Headers, unitId: string, extra: object = {}) =>
    call("POST", "/viewings", who, {
      unitId,
      date,
      startTime: "14:00",
      durationMin: 30,
      prospect,
      ...extra,
    });
  const kindsFor = async (subjectId: string) =>
    (
      await db
        .select({ kind: notifications.kind, userId: notifications.userId, params: notifications.params })
        .from(notifications)
        .where(eq(notifications.subjectId, subjectId))
    ).sort((a, b) => `${a.kind}${a.userId}`.localeCompare(`${b.kind}${b.userId}`));
  const emailOf = async (id: string) =>
    (await db.select({ email: users.email }).from(users).where(eq(users.id, id)))[0]!.email;

  beforeAll(async () => {
    for (const [name, role] of [
      ["wong", "admin"],
      ["lee", "admin"],
      ["tan", "agent"],
      ["lim", "agent"],
    ] as const) {
      ids[name] = await seedUser(db, role, name);
      as[name] = await sessionFor(db, ids[name], clock);
    }
    propertyId = (
      await call("POST", "/properties", as.wong, {
        name: `Viewing Court ${newId().slice(-8)}`,
        address: "Jalan 9",
      })
    ).json().property.id;
  });
  beforeEach(() => {
    date = `2027-04-${String(++day).padStart(2, "0")}`;
  });
  afterAll(async () => {
    await emailsSettled();
    await app.close();
    await pool.end();
  });

  test("TC-VIEW-001 US-27 story: an Agent requests a viewing; 45 min; theirs to attend; every Admin is told", async () => {
    const unitId = await unit();
    const res = await book(as.tan, unitId, { durationMin: 45 });
    expect(res.statusCode).toBe(201);
    const v = res.json().viewing;
    expect(v).toMatchObject({
      status: "requested",
      durationMin: 45,
      startsAt: at("14:00"),
      assigned: { id: ids.tan, role: "agent" },
      attending: { id: ids.tan, role: "agent" },
      prospect: { name: prospect.name, phone: prospect.phone },
    });
    const told = await kindsFor(v.id);
    expect(told.map((k) => [k.kind, k.userId]).filter(([, u]) => u === ids.wong || u === ids.lee)).toEqual(
      [
        ["viewing_requested", ids.lee],
        ["viewing_requested", ids.wong],
      ].sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`)),
    );
    expect(told.some((k) => k.userId === ids.lim || k.userId === ids.tan)).toBe(false);
    expect(JSON.stringify(told)).not.toContain(prospect.name);
    // The email goes straight away: unit and time, never the prospect.
    await emailsSettled();
    const to = await emailOf(ids.wong);
    const mail = mailer.sent.find((m) => m.to === to && m.text.includes("14:00 (45 min)"));
    expect(mail?.subject).toMatch(/^Viewing request from tan/i);
    expect(mail?.text).not.toContain("Wong Kah Lok");
    expect(mail?.text).not.toContain("012-888");
  });

  test("TC-VIEW-002 the prospect's name and phone are required; the time can't be in the past", async () => {
    const unitId = await unit();
    expect((await book(as.tan, unitId, { prospect: { name: "", phone: "012-888 1234" } })).statusCode).toBe(
      400,
    );
    expect((await book(as.tan, unitId, { prospect: { name: "Mr Lee", phone: "" } })).statusCode).toBe(400);
    expect((await book(as.tan, unitId, { durationMin: 20 })).statusCode).toBe(400);
    const past = await book(as.tan, unitId, { date: "2027-03-16", startTime: "08:30" });
    expect(past.statusCode).toBe(400);
    expect(past.json().error.details.fields).toEqual([{ path: "startTime", code: "past" }]);
  });

  test("TC-VIEW-014 Lim's pending request shows as 'pending' (no names) and may still be requested; an approved one is 'busy' and may not", async () => {
    const unitId = await unit();
    const lims = (await book(as.lim, unitId)).json().viewing;
    const seen = (await call("GET", `/viewings/slots?unitId=${unitId}&date=${date}`, as.tan)).json();
    expect(seen).toEqual({
      slots: [{ startsAt: at("14:00"), durationMin: 30, state: "pending", mine: false }],
    });
    expect((await book(as.tan, unitId)).statusCode).toBe(201);

    await call("POST", `/viewings/${lims.id}/approve`, as.wong);
    const after = (await call("GET", `/viewings/slots?unitId=${unitId}&date=${date}`, as.tan)).json();
    expect(after.slots.map((s: { state: string }) => s.state)).toEqual(["busy"]);
    const refused = await book(as.tan, unitId, { startTime: "14:15" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("SLOT_BUSY");
    // Right after it ends is free.
    expect((await book(as.tan, unitId, { startTime: "14:30" })).statusCode).toBe(201);
  });

  test("TC-VIEW-008 the attending person already has a viewing 14:15–14:45: warned, then saved when confirmed", async () => {
    const [a, b] = [await unit(), await unit()];
    await book(as.tan, a, { startTime: "14:15" });
    const warned = await book(as.tan, b);
    expect(warned.statusCode).toBe(422);
    expect(warned.json().error.details.warnings).toEqual([
      { code: "ATTENDING_OVERLAP", startsAt: at("14:15"), durationMin: 30 },
    ]);
    expect((await book(as.tan, b, { confirm: true })).statusCode).toBe(201);
  });

  test("TC-VIEW-009 an Admin booking a Reserved unit is warned; an Agent can't pick it at all (404, audited)", async () => {
    const reserved = await unit("reserved");
    const warned = await book(as.wong, reserved);
    expect(warned.json().error.details.warnings).toEqual([
      { code: "UNIT_NOT_AVAILABLE", status: "reserved" },
    ]);
    expect((await book(as.wong, reserved, { confirm: true })).statusCode).toBe(201);
    expect((await book(as.tan, reserved)).statusCode).toBe(404);
    const [denied] = await db
      .select({ entityId: auditEntries.entityId })
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, ids.tan)))
      .orderBy(desc(auditEntries.at))
      .limit(1);
    expect(denied?.entityId).toBe(reserved);
  });

  test("TC-VIEW-012 US-38: Tan and Lim both request 14:00; approving Tan's declines Lim's with the standard reason", async () => {
    const unitId = await unit();
    const tans = (await book(as.tan, unitId)).json().viewing;
    const lims = (await book(as.lim, unitId, { startTime: "14:15" })).json().viewing;
    const approved = await call("POST", `/viewings/${tans.id}/approve`, as.wong);
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({ viewing: { status: "scheduled" }, declined: 1 });
    const lim = (await call("GET", `/viewings/${lims.id}`, as.lim)).json().viewing;
    expect(lim).toMatchObject({ status: "declined", decisionReason: "overlap" });
    expect((await kindsFor(tans.id)).map((k) => [k.kind, k.userId])).toContainEqual([
      "viewing_approved",
      ids.tan,
    ]);
    expect((await kindsFor(lims.id)).map((k) => [k.kind, k.userId])).toContainEqual([
      "viewing_declined",
      ids.lim,
    ]);
    // Approving again, or an overlapping one, is refused.
    expect((await call("POST", `/viewings/${tans.id}/approve`, as.wong)).json().error.code).toBe(
      "NOT_A_REQUEST",
    );
  });

  test("TC-VIEW-012.2 or the Admin declines both with 'Owner visiting'; both see that reason; Agents can't decide", async () => {
    const unitId = await unit();
    const tans = (await book(as.tan, unitId)).json().viewing;
    const lims = (await book(as.lim, unitId)).json().viewing;
    expect((await call("POST", `/viewings/${tans.id}/approve`, as.lim)).statusCode).toBe(404);
    for (const v of [tans, lims]) {
      const res = await call("POST", `/viewings/${v.id}/decline`, as.wong, { reason: "Owner visiting" });
      expect(res.json().viewing).toMatchObject({ status: "declined", decisionReason: "Owner visiting" });
    }
    const told = await kindsFor(lims.id);
    expect(told.find((k) => k.kind === "viewing_declined")?.params).toMatchObject({
      reason: "Owner visiting",
    });
  });

  test("TC-VIEW-016 a request nobody decided by 14:00 expires and Tan is told; it can't be approved after", async () => {
    const unitId = await unit();
    const tans = (await book(as.tan, unitId, { date: "2027-03-16", startTime: "15:00" })).json().viewing;
    expect(await expireRequests(deps)).toBe(0);
    clock.advance(6 * 3600_000); // 15:00
    expect(await expireRequests(deps)).toBeGreaterThanOrEqual(1);
    expect((await call("GET", `/viewings/${tans.id}`, as.tan)).json().viewing.status).toBe("expired");
    expect((await kindsFor(tans.id)).map((k) => [k.kind, k.userId])).toContainEqual([
      "viewing_expired",
      ids.tan,
    ]);
    expect((await call("POST", `/viewings/${tans.id}/approve`, as.wong)).json().error.code).toBe(
      "NOT_A_REQUEST",
    );
    clock.advance(-6 * 3600_000);
  });

  test("TC-VIEW-003 US-28: an Admin's booking is approved at once; theirs by default, or assigned to Tan and attended by Lim", async () => {
    const unitId = await unit();
    const own = (await book(as.wong, unitId, { startTime: "10:00" })).json().viewing;
    expect(own).toMatchObject({
      status: "scheduled",
      assigned: { id: ids.wong, role: "admin" },
      attending: { id: ids.wong, role: "admin" },
    });
    expect(await kindsFor(own.id)).toEqual([]); // nobody else to tell

    const handed = (
      await book(as.wong, unitId, { startTime: "16:00", assignedUserId: ids.tan, attendingUserId: ids.lim })
    ).json().viewing;
    expect(handed).toMatchObject({
      assigned: { id: ids.tan },
      attending: { id: ids.lim },
      status: "scheduled",
    });
    expect((await kindsFor(handed.id)).map((k) => [k.kind, k.userId]).sort()).toEqual(
      [
        ["viewing_scheduled", ids.lim],
        ["viewing_scheduled", ids.tan],
      ].sort(),
    );
    // An Agent can't choose who attends.
    const refused = await book(as.tan, unitId, { startTime: "18:00", attendingUserId: ids.lim });
    expect(refused.json().error.details.fields).toEqual([{ path: "attendingUserId", code: "agent" }]);
  });

  test("TC-ACL-003 a viewing's prospect is only for Admins and its assigned and attending persons", async () => {
    const unitId = await unit();
    const tans = (await book(as.tan, unitId)).json().viewing;
    expect((await call("GET", `/viewings/${tans.id}`, as.lim)).statusCode).toBe(404);
    expect((await call("GET", `/viewings/${tans.id}`, as.lee)).json().viewing.prospect.phone).toBe(
      prospect.phone,
    );
    const limsList = (await call("GET", "/viewings", as.lim)).json().viewings as { id: string }[];
    expect(limsList.some((v) => v.id === tans.id)).toBe(false);
    const tansList = (await call("GET", "/viewings", as.tan)).json().viewings as { id: string }[];
    expect(tansList.some((v) => v.id === tans.id)).toBe(true);
  });

  test("TC-VIEW-012.3 Tan cancels his own request (Admins told); Lim can't; a cancelled one can't be approved", async () => {
    const unitId = await unit();
    const tans = (await book(as.tan, unitId)).json().viewing;
    expect((await call("POST", `/viewings/${tans.id}/cancel`, as.lim)).statusCode).toBe(404);
    const res = await call("POST", `/viewings/${tans.id}/cancel`, as.tan, {});
    expect(res.json().viewing.status).toBe("cancelled");
    expect((await kindsFor(tans.id)).map((k) => [k.kind, k.userId])).toContainEqual([
      "viewing_cancelled",
      ids.wong,
    ]);
    expect((await call("POST", `/viewings/${tans.id}/approve`, as.wong)).json().error.code).toBe(
      "NOT_A_REQUEST",
    );
    expect((await call("POST", `/viewings/${tans.id}/cancel`, as.tan, {})).json().error.code).toBe(
      "VIEWING_CLOSED",
    );
  });

  test("TC-NOT-007 the viewing-day reminder: assigned and attending persons of today's approved viewings, once", async () => {
    const unitId = await unit();
    const v = (
      await book(as.wong, unitId, {
        date: "2027-03-17",
        startTime: "11:00",
        assignedUserId: ids.tan,
        attendingUserId: ids.lim,
      })
    ).json().viewing;
    await remindTodaysViewings(db, "2027-03-16");
    expect((await kindsFor(v.id)).filter((k) => k.kind === "viewing_today")).toEqual([]);
    await remindTodaysViewings(db, "2027-03-17");
    await remindTodaysViewings(db, "2027-03-17");
    const today = (await kindsFor(v.id)).filter((k) => k.kind === "viewing_today");
    expect(today.map((k) => k.userId).sort()).toEqual([ids.tan, ids.lim].sort());
    await sendPendingEmails(deps);
    const to = await emailOf(ids.lim);
    const mail = mailer.sent.find((m) => m.to === to && m.subject.startsWith("Viewing today"));
    expect(mail?.text).toContain("17/03/2027 11:00 (30 min)");
  });

  test("TC-NOT-007.3 a viewing at 00:00 belongs to its day: reminded, and listed as today's", async () => {
    const unitId = await unit();
    const v = (
      await book(as.wong, unitId, { date: "2027-03-19", startTime: "00:00", attendingUserId: ids.tan })
    ).json().viewing;
    await remindTodaysViewings(db, "2027-03-19");
    // The Admin it is assigned to and the Agent who attends.
    const told = (await kindsFor(v.id)).filter((k) => k.kind === "viewing_today").map((k) => k.userId);
    expect(told.sort()).toEqual([ids.wong, ids.tan].sort());
  });

  test("TC-NOT-005.4 the digest lists requests waiting and today's viewings, with the user, never the prospect", async () => {
    const unitId = await unit();
    await book(as.tan, unitId, { date: "2027-03-18", startTime: "10:00" });
    await book(as.wong, unitId, { date: "2027-03-16", startTime: "17:00", attendingUserId: ids.lim });
    const digest = await digestFor(db, "2027-03-16");
    expect(digest.requests?.some((r) => r.who === "tan" || r.who?.toLowerCase().includes("tan"))).toBe(true);
    expect(digest.viewings?.some((r) => r.date === "2027-03-16T09:00:00.000Z")).toBe(true);
    expect(JSON.stringify(digest)).not.toContain("Wong Kah Lok");
  });

  test("TC-DEL-001.3 a unit with viewings to come can't be deleted", async () => {
    const unitId = await unit();
    await book(as.tan, unitId);
    const res = await app.inject({ method: "DELETE", url: `/api/v1/units/${unitId}`, headers: as.wong });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("UNIT_HAS_VIEWINGS");
    const rows = await db
      .select({ id: viewings.id })
      .from(viewings)
      .where(inArray(viewings.unitId, [unitId]));
    expect(rows).toHaveLength(1);
  });
});
