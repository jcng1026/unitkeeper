import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { dailyRuns, notificationDeliveries, notifications, users } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { type Mail, memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";
import {
  dailyRun,
  deliveryProblems,
  digestFor,
  pastRunTime,
  runIfDue,
  sendDigests,
  sendPendingEmails,
  sendRenewalReminders,
  sendRentReminders,
} from "./run.ts";

// The daily run against a real PostgreSQL, with the mail kept in memory: US-22 rent reminders (FR-NOT-001 to
// -004, -008, -009, -012, -013; BR-02/03), US-24 renewal reminders (FR-NOT-006), US-23 the digest (FR-NOT-005,
// CR-010) and US-34 settings for them (FR-SET-001/002). Runs are narrowed to this file's tenancies and Admins (ReminderScope): other test
// files share the database at the same time.
const url = process.env.DATABASE_URL;

type Month = { id: string; dueDate: string };

describe.skipIf(!url)("US-22/23/24 the daily run", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-03-08T01:00:00Z")); // 08/03/2027 09:00 in Malaysia
  const mailer = memoryMailer();
  const app = buildApp({ pool, clock, mailer, appUrl: "https://uk.test", ...TEST_OPTIONS });
  const deps = { db, clock, mailer, appUrl: "https://uk.test" };
  let adminA: string;
  let adminB: string;
  let tanId: string;
  let admin: Record<string, string>;
  let propertyId: string;
  let renterId: string;
  const admins = () => ({ adminIds: [adminA, adminB] });
  const scope = (tenancyIds: string[]) => ({ tenancyIds, ...admins() });

  const call = (method: "GET" | "POST" | "PATCH", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  /** Moves the clock to a Malaysian wall-clock time and signs in again (long jumps end sessions). */
  const at = async (myt: string) => {
    clock.advance(new Date(`${myt}:00+08:00`).getTime() - clock.now().getTime());
    admin = await sessionFor(db, adminA, clock);
  };
  let n = 0;
  /** A tenancy from 15/02/2027, February paid before UnitKeeper: March (15/03) is the first month owed. */
  const tenancy = async (extra: object = {}) => {
    const unitId = (
      await call("POST", "/units", admin, { propertyId, unitNumber: `R-${++n}-${newId().slice(-4)}` })
    ).json().unit.id;
    const t = (
      await call("POST", "/tenancies", admin, {
        unitId,
        renterId,
        startDate: "2027-02-15",
        durationMonths: 12,
        monthlyRentSen: 180000,
        paidUpTo: "2027-02",
        ...extra,
      })
    ).json().tenancy as { id: string; periods: Month[] };
    return t;
  };
  const kindsFor = async (subjectId: string, userIds: string[]) =>
    (
      await db
        .select({ kind: notifications.kind, forDate: notifications.forDate, userId: notifications.userId })
        .from(notifications)
        .where(and(eq(notifications.subjectId, subjectId), inArray(notifications.userId, userIds)))
    ).sort((a, b) => a.forDate.localeCompare(b.forDate));
  const mailsTo = async (userId: string) => {
    const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    return mailer.sent.filter((m) => m.to === u!.email);
  };

  beforeAll(async () => {
    adminA = await seedUser(db, "admin", "wong");
    adminB = await seedUser(db, "admin", "lee");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminA, clock);
    propertyId = (
      await call("POST", "/properties", admin, {
        name: `Reminder Court ${newId().slice(-8)}`,
        address: "Jalan 4",
      })
    ).json().property.id;
    renterId = (
      await call("POST", "/renters", admin, {
        fullName: "Ali bin Abu",
        idType: "nric",
        idNumber: `9001${String(Date.now()).slice(-8)}`,
        phone: `015-${String(Date.now()).slice(-8)}`,
      })
    ).json().renter.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-NOT-002 US-22 story: due 15/03 unpaid: 08/03, 15/03, 16/03, 17/03; paid 17/03 14:00, none on 18/03", async () => {
    await at("2027-03-08T09:00");
    const t = await tenancy();
    const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
    for (const day of ["2027-03-08", "2027-03-09", "2027-03-14", "2027-03-15", "2027-03-16", "2027-03-17"]) {
      await sendRentReminders(deps, day, scope([t.id]));
    }
    // The payment, recorded on 17/03 at 14:00.
    await at("2027-03-17T14:00");
    await call("POST", `/rent-periods/${march.id}/payments`, admin, {
      amountSen: 180000,
      paidOn: "2027-03-17",
      method: "duitnow_qr",
    });
    await sendRentReminders(deps, "2027-03-18", scope([t.id]));
    const kinds = await kindsFor(march.id, [adminA]);
    expect(kinds.map((k) => [k.forDate, k.kind])).toEqual([
      ["2027-03-08", "rent_d7"],
      ["2027-03-15", "rent_due"],
      ["2027-03-16", "rent_overdue"],
      ["2027-03-17", "rent_overdue"],
    ]);
  });

  test("TC-NOT-004 CR-006 two Admins: both get each reminder; Agents never do", async () => {
    await at("2027-03-08T09:00");
    const t = await tenancy();
    const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
    // Not narrowed to Admins this time: every active Admin, as in the app.
    await sendRentReminders(deps, "2027-03-15", { tenancyIds: [t.id] });
    const kinds = await kindsFor(march.id, [adminA, adminB, tanId]);
    expect(kinds.map((k) => k.userId).sort()).toEqual([adminA, adminB].sort());
  });

  test("TC-NOT-013 run again the same day (a restart): no second notification", async () => {
    await at("2027-03-08T09:00");
    const t = await tenancy();
    const first = await sendRentReminders(deps, "2027-03-16", scope([t.id]));
    const again = await sendRentReminders(deps, "2027-03-16", scope([t.id]));
    expect(first.notified).toBe(2);
    expect(again.notified).toBe(0);
  });

  test("TC-NOT-008 CR-010 a rent reminder is in the app only: its email is the digest", async () => {
    await at("2027-03-08T09:00");
    const t = await tenancy();
    const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
    await sendRentReminders(deps, "2027-03-15", scope([t.id]));
    const deliveries = await db
      .select({ id: notificationDeliveries.id })
      .from(notificationDeliveries)
      .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
      .where(eq(notifications.subjectId, march.id));
    expect(await kindsFor(march.id, [adminA, adminB])).toHaveLength(2);
    expect(deliveries).toEqual([]);
  });

  test("TC-NOT-013.2 the daily run completes once a day: started again at 12:00 it does nothing", async () => {
    // A day no other test uses, cleared first so the test can run again; nothing is owed that far ahead.
    const day = "2299-06-15";
    await db.delete(dailyRuns).where(eq(dailyRuns.runDate, day));
    clock.advance(new Date(`${day}T11:30:00+08:00`).getTime() - clock.now().getTime());
    const first = await dailyRun(deps);
    clock.advance(30 * 60_000);
    const second = await dailyRun(deps);
    expect([first.skipped, second.skipped]).toEqual([false, true]);
    const [row] = await db.select().from(dailyRuns).where(eq(dailyRuns.runDate, day));
    expect(row?.finishedAt).not.toBeNull();
    await at("2027-03-08T09:00");
  });

  test("TC-NOT-009 the digest email: property, unit, amount, dates and a link, in the Admin's language; no renter", async () => {
    await at("2027-03-08T09:00");
    await db.update(users).set({ language: "zh-CN" }).where(eq(users.id, adminB));
    const t = await tenancy();
    const unitNumber = (await call("GET", `/tenancies/${t.id}`, admin)).json().tenancy.unitNumber as string;
    await sendDigests(deps, "2027-03-17", scope([t.id]));
    await sendPendingEmails(deps, admins());
    const isThis = (m: Mail) => m.text.includes(unitNumber);
    const [en] = (await mailsTo(adminA)).filter(isThis);
    expect(en!.subject).toBe("UnitKeeper today · Rent overdue: 1");
    expect(en!.text).toContain(`Rent overdue (1)\n- ${unitNumber}, Reminder Court`);
    expect(en!.text).toContain("· RM 1,800.00 · 2 days overdue");
    expect(en!.text).toContain("Open UnitKeeper: https://uk.test/");
    const [zh] = (await mailsTo(adminB)).filter(isThis);
    expect(zh!.subject).toBe("UnitKeeper 今日提醒 · 逾期租金：1");
    expect(zh!.text).toContain("· RM 1,800.00 · 逾期 2 天");
    for (const mail of [en!, zh!]) {
      expect(mail.text).not.toContain("Ali");
      expect(mail.subject).not.toContain("Ali");
      expect(mail.text).not.toMatch(/01\d-\d{8}/); // no phone number
    }
    await db.update(users).set({ language: "en" }).where(eq(users.id, adminB));
  });

  test("TC-NOT-012 the digest email fails 3 times: the reminders are in the app; Admins see a delivery problem", async () => {
    await at("2027-03-08T09:00");
    const t = await tenancy();
    const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
    await sendRentReminders(deps, "2027-03-18", scope([t.id]));
    await sendDigests(deps, "2027-03-18", scope([t.id]));
    const before = await deliveryProblems(db);
    const broken = { ...deps, mailer: { send: () => Promise.reject(new Error("SMTP down")) } };
    for (let i = 0; i < 3; i++) await sendPendingEmails(broken, admins());
    const deliveries = await db
      .select({ status: notificationDeliveries.status, attempts: notificationDeliveries.attempts })
      .from(notificationDeliveries)
      .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
      .where(
        and(
          eq(notifications.kind, "digest"),
          eq(notifications.forDate, "2027-03-18"),
          inArray(notifications.userId, [adminA, adminB]),
        ),
      );
    expect(deliveries).toEqual([
      { status: "failed", attempts: 3 },
      { status: "failed", attempts: 3 },
    ]);
    // A 4th try never happens.
    await sendPendingEmails(broken, admins());
    expect((await kindsFor(march.id, [adminA])).map((k) => k.kind)).toEqual(["rent_overdue"]);
    expect(await deliveryProblems(db)).toBeGreaterThanOrEqual(before + 2);
    const res = await call("GET", "/notifications/delivery-problems", admin);
    expect(res.json().count).toBeGreaterThanOrEqual(2);
    const tan = await sessionFor(db, tanId, clock);
    expect((await call("GET", "/notifications/delivery-problems", tan)).statusCode).toBe(404);
  });

  test("TC-NOT-012.3 once a later email to the same Admins goes through, their delivery problem goes away", async () => {
    await at("2027-03-08T09:00");
    const t = await tenancy();
    const broken = { ...deps, mailer: { send: () => Promise.reject(new Error("SMTP down")) } };
    await sendDigests(deps, "2027-03-21", scope([t.id]));
    for (let i = 0; i < 3; i++) await sendPendingEmails(broken, admins());
    const failing = await deliveryProblems(db);
    expect(failing).toBeGreaterThanOrEqual(2);
    // Mail works again: the next morning's digest reaches both Admins.
    clock.advance(24 * 3600_000);
    await sendDigests(deps, "2027-03-22", scope([t.id]));
    await sendPendingEmails(deps, admins());
    expect(await deliveryProblems(db)).toBeLessThanOrEqual(failing - 2);
  });

  test("TC-NOT-003 a tenancy entered after the early-reminder day shows its reminder in the app at once", async () => {
    const remindingApp = buildApp({
      pool,
      clock,
      mailer,
      appUrl: "https://uk.test",
      ...TEST_OPTIONS,
      remindNewTenancies: true,
    });
    try {
      await at("2027-03-12T10:00"); // 3 days before March is due: its early-reminder day (08/03) has passed
      const unitId = (
        await remindingApp.inject({
          method: "POST",
          url: "/api/v1/units",
          headers: admin,
          payload: { propertyId, unitNumber: `R-late-${newId().slice(-4)}` },
        })
      ).json().unit.id;
      const t = (
        await remindingApp.inject({
          method: "POST",
          url: "/api/v1/tenancies",
          headers: admin,
          payload: {
            unitId,
            renterId,
            startDate: "2027-02-15",
            durationMonths: 12,
            monthlyRentSen: 180000,
            paidUpTo: "2027-02",
          },
        })
      ).json().tenancy as { id: string; periods: Month[] };
      const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
      expect((await kindsFor(march.id, [adminA])).map((k) => [k.forDate, k.kind])).toEqual([
        ["2027-03-12", "rent_d7"],
      ]);
      // The next days' runs don't repeat it; the due date has its own.
      await sendRentReminders(deps, "2027-03-13", scope([t.id]));
      await sendRentReminders(deps, "2027-03-15", scope([t.id]));
      expect((await kindsFor(march.id, [adminA])).map((k) => k.kind)).toEqual(["rent_d7", "rent_due"]);
    } finally {
      await remindingApp.close();
    }
  });

  test("TC-NOT-002.5 BR-03 no reminders once the tenancy has ended or the renter has moved out", async () => {
    await at("2027-03-08T09:00");
    // Ended 14/02/2027 with its last month (15/01) unpaid.
    const ended = await tenancy({ startDate: "2026-02-15", paidUpTo: "2026-12" });
    const january = ended.periods.find((m) => m.dueDate === "2027-01-15")!;
    await sendRentReminders(deps, "2027-03-16", scope([ended.id]));
    expect(await kindsFor(january.id, [adminA])).toEqual([]);
    // Moved out on 10/03 with March unpaid: no reminders from 10/03.
    const left = await tenancy();
    await call("POST", `/tenancies/${left.id}/close`, admin, { moveOutDate: "2027-03-10" });
    await sendRentReminders(deps, "2027-03-16", scope([left.id]));
    expect(await kindsFor(left.periods.find((m) => m.dueDate === "2027-03-15")!.id, [adminA])).toEqual([]);
  });

  test("TC-NOT-001 the run time: before 09:00 in Malaysia no catch-up, from 09:00 on yes", () => {
    expect(pastRunTime(new Date("2027-03-16T00:59:00Z"))).toBe(false); // 08:59 MYT
    expect(pastRunTime(new Date("2027-03-16T01:00:00Z"))).toBe(true); // 09:00 MYT
    expect(pastRunTime(new Date("2027-03-16T03:30:00Z"))).toBe(true); // 11:30 MYT
  });

  test("TC-NOT-011 US-34 run time changed to 08:30: the run starts at 08:30, once", async () => {
    // A day no other test runs on; cleared first so the test can run again.
    const day = "2299-07-01";
    await db.delete(dailyRuns).where(eq(dailyRuns.runDate, day));
    await at("2027-03-08T09:00");
    const saved = await call("PATCH", "/settings", admin, { runTime: "08:30" });
    expect(saved.json().settings.runTime).toBe("08:30");
    try {
      clock.advance(new Date(`${day}T08:29:00+08:00`).getTime() - clock.now().getTime());
      expect(await runIfDue(deps)).toBeNull();
      clock.advance(60_000);
      expect((await runIfDue(deps))?.skipped).toBe(false);
      clock.advance(60_000);
      expect((await runIfDue(deps))?.skipped).toBe(true);
    } finally {
      await at("2027-03-08T09:00");
      await call("PATCH", "/settings", admin, { runTime: "09:00" });
    }
    expect(pastRunTime(new Date("2027-03-16T00:29:00Z"), "08:30")).toBe(false); // 08:29 MYT
    expect(pastRunTime(new Date("2027-03-16T00:30:00Z"), "08:30")).toBe(true);
  });

  test("TC-NOT-002.6 US-34 rent lead time 10 days: the early reminder comes 10 days before", async () => {
    await at("2027-03-08T09:00");
    await call("PATCH", "/settings", admin, { rentLeadDays: 10 });
    try {
      const t = await tenancy();
      const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
      for (const day of ["2027-03-04", "2027-03-05", "2027-03-08"]) {
        await sendRentReminders(deps, day, scope([t.id]));
      }
      expect((await kindsFor(march.id, [adminA])).map((k) => [k.forDate, k.kind])).toEqual([
        ["2027-03-05", "rent_d7"],
      ]);
    } finally {
      await call("PATCH", "/settings", admin, { rentLeadDays: 7 });
    }
  });

  test("TC-NOT-006 US-24 renewal: ends 14/01/2028, one reminder on 15/11/2027 to each Admin; none if renewed or closed", async () => {
    await at("2027-03-08T09:00");
    const from = { startDate: "2027-01-15", paidUpTo: "2027-02" };
    const ending = await tenancy(from);
    const renewed = await tenancy(from);
    const closed = await tenancy(from);
    const renew = await call("POST", `/tenancies/${renewed.id}/renew`, admin, {
      durationMonths: 12,
      monthlyRentSen: 180000,
    });
    expect(renew.statusCode).toBe(201);
    await call("POST", `/tenancies/${closed.id}/close`, admin, { moveOutDate: "2027-12-31" });
    const ids = [ending.id, renewed.id, closed.id];
    for (const day of ["2027-11-14", "2027-11-15", "2027-11-16", "2028-01-14"]) {
      await sendRenewalReminders(deps, day, scope(ids));
    }
    const got = await db
      .select({
        subjectId: notifications.subjectId,
        forDate: notifications.forDate,
        userId: notifications.userId,
        params: notifications.params,
      })
      .from(notifications)
      .where(and(eq(notifications.kind, "renewal"), inArray(notifications.subjectId, ids)));
    expect(got.map((n) => [n.subjectId, n.forDate])).toEqual([
      [ending.id, "2027-11-15"],
      [ending.id, "2027-11-15"],
    ]);
    expect(got.map((n) => n.userId).sort()).toEqual([adminA, adminB].sort());
    expect(got[0]!.params).toMatchObject({ endDate: "2028-01-14" });
    expect(JSON.stringify(got[0]!.params)).not.toContain("Ali");
  });

  test("TC-NOT-006.2 US-34 renewal lead time 90 days; a tenancy entered later gets its reminder on the next run", async () => {
    await at("2027-03-08T09:00");
    await call("PATCH", "/settings", admin, { renewalLeadDays: 90 });
    try {
      const t = await tenancy({ startDate: "2027-01-15", paidUpTo: "2027-02" });
      // Ends 14/01/2028: 91 days before is 15/10 (nothing yet); 01/12 is past the mark, as if entered late.
      for (const day of ["2027-10-15", "2027-12-01", "2027-12-02"]) {
        await sendRenewalReminders(deps, day, scope([t.id]));
      }
      expect((await kindsFor(t.id, [adminA])).map((k) => [k.forDate, k.kind])).toEqual([
        ["2027-12-01", "renewal"],
      ]);
    } finally {
      await call("PATCH", "/settings", admin, { renewalLeadDays: 60 });
    }
  });

  test("TC-NOT-005 US-23 the digest: rent due soon, overdue, ending soon, ended not closed; once a day per Admin", async () => {
    await at("2027-03-08T09:00");
    const owing = await tenancy(); // March (15/03) unpaid; April due 15/04
    const ending = await tenancy({ startDate: "2026-05-15", paidUpTo: "2027-04" }); // ends 14/05/2027
    const ended = await tenancy({ startDate: "2026-03-10", paidUpTo: "2027-02" }); // ended 09/03/2027
    const ids = [owing.id, ending.id, ended.id];
    const digest = await digestFor(db, "2027-04-10", scope(ids));
    // Narrowed to these tenancies, the digest leaves viewings out (they are tested with viewings).
    expect(digest.counts).toEqual({ due: 1, overdue: 1, renewals: 1, ended: 1, requests: 0, viewings: 0 });
    expect(digest.due[0]).toMatchObject({ date: "2027-04-15", amountSen: 180000 });
    expect(digest.overdue[0]).toMatchObject({ date: "2027-03-15", amountSen: 180000, days: 26 });
    expect(digest.renewals[0]).toMatchObject({ date: "2027-05-14" });
    expect(digest.ended[0]).toMatchObject({ date: "2027-03-09" });
    // Rent due today is "due soon", not yet overdue.
    const dueToday = await digestFor(db, "2027-04-15", scope([owing.id]));
    expect(dueToday.due.map((i) => i.date)).toEqual(["2027-04-15"]);
    expect(dueToday.overdue.map((i) => i.date)).toEqual(["2027-03-15"]);

    const first = await sendDigests(deps, "2027-04-10", scope(ids));
    const again = await sendDigests(deps, "2027-04-10", scope(ids));
    expect([first.digests, again.digests]).toEqual([2, 0]);
    const rows = await db
      .select({ userId: notifications.userId, link: notifications.link })
      .from(notifications)
      .where(
        and(
          eq(notifications.kind, "digest"),
          eq(notifications.forDate, "2027-04-10"),
          inArray(notifications.userId, [adminA, adminB, tanId]),
        ),
      );
    expect(rows.map((r) => r.userId).sort()).toEqual([adminA, adminB].sort());
    expect(rows[0]!.link).toBe("/");
  });

  test("TC-NOT-010 US-23 nothing needs attention: no digest", async () => {
    await at("2027-03-08T09:00");
    const paidAhead = await tenancy({ paidUpTo: "2027-12" });
    expect((await sendDigests(deps, "2027-03-20", scope([paidAhead.id]))).digests).toBe(0);
  });

  test("TC-NOT-005.3 rent still owed after the renter moved out stays in the digest (no daily reminder); no renter name", async () => {
    await at("2027-03-08T09:00");
    // Moves out on 16/03, the day after March was due; March is never paid.
    const left = await tenancy();
    await call("POST", `/tenancies/${left.id}/close`, admin, { moveOutDate: "2027-03-16" });
    const march = left.periods.find((m) => m.dueDate === "2027-03-15")!;
    await sendRentReminders(deps, "2027-03-20", scope([left.id]));
    expect(await kindsFor(march.id, [adminA])).toEqual([]); // BR-03: the daily reminders have stopped
    const digest = await digestFor(db, "2027-03-20", scope([left.id]));
    expect(digest.overdue).toEqual([
      expect.objectContaining({ date: "2027-03-15", amountSen: 180000, days: 5 }),
    ]);
    expect(JSON.stringify(digest)).not.toMatch(/renterName|Ali/);
  });
});
