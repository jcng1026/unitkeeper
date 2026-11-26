import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { dailyRuns, notificationDeliveries, notifications, users } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { type Mail, memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";
import { dailyRun, deliveryProblems, pastRunTime, sendPendingEmails, sendRentReminders } from "./run.ts";

// US-22 Rent reminders (FR-NOT-001 to -004, -008, -009, -012, -013; BR-02/03) against a real PostgreSQL, with
// the mail kept in memory. Runs are narrowed to this file's tenancies and Admins (ReminderScope): other test
// files share the database at the same time.
const url = process.env.DATABASE_URL;

type Month = { id: string; dueDate: string };

describe.skipIf(!url)("US-22 rent reminders", () => {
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

  const call = (method: "GET" | "POST", path: string, headers: object, payload?: object) =>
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

  test("TC-NOT-013 run again the same day (a restart): no second notification, no second email", async () => {
    await at("2027-03-08T09:00");
    const t = await tenancy();
    const first = await sendRentReminders(deps, "2027-03-16", scope([t.id]));
    await sendPendingEmails(deps, admins());
    const mails = (await mailsTo(adminA)).length;
    const again = await sendRentReminders(deps, "2027-03-16", scope([t.id]));
    await sendPendingEmails(deps, admins());
    expect(first.notified).toBe(2);
    expect(again.notified).toBe(0);
    expect((await mailsTo(adminA)).length).toBe(mails);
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

  test("TC-NOT-009 the email: property, unit, amount, due date and a link, in the Admin's language; no renter", async () => {
    await at("2027-03-08T09:00");
    await db.update(users).set({ language: "zh-CN" }).where(eq(users.id, adminB));
    const t = await tenancy();
    await sendRentReminders(deps, "2027-03-17", scope([t.id]));
    await sendPendingEmails(deps, admins());
    const isThis = (m: Mail) => m.text.includes(`/tenancies/${t.id}`);
    const [en] = (await mailsTo(adminA)).filter(isThis);
    expect(en!.subject).toMatch(/^Rent overdue 2 days: R-\d+-\w+, Reminder Court/);
    expect(en!.text).toContain("Amount: RM 1,800.00");
    expect(en!.text).toContain("Due: 15/03/2027");
    expect(en!.text).toContain(`https://uk.test/tenancies/${t.id}`);
    const [zh] = (await mailsTo(adminB)).filter(isThis);
    expect(zh!.subject).toMatch(/^租金逾期 2 天：/);
    for (const mail of [en!, zh!]) {
      expect(mail.text).not.toContain("Ali");
      expect(mail.subject).not.toContain("Ali");
      expect(mail.text).not.toMatch(/01\d-\d{8}/); // no phone number
    }
    await db.update(users).set({ language: "en" }).where(eq(users.id, adminB));
  });

  test("TC-NOT-012 email fails 3 times: the in-app reminder is there; Admins see a delivery problem", async () => {
    await at("2027-03-08T09:00");
    const t = await tenancy();
    const march = t.periods.find((m) => m.dueDate === "2027-03-15")!;
    await sendRentReminders(deps, "2027-03-15", scope([t.id]));
    const before = await deliveryProblems(db);
    const broken = { ...deps, mailer: { send: () => Promise.reject(new Error("SMTP down")) } };
    for (let i = 0; i < 3; i++) await sendPendingEmails(broken, admins());
    const deliveries = await db
      .select({ status: notificationDeliveries.status, attempts: notificationDeliveries.attempts })
      .from(notificationDeliveries)
      .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
      .where(eq(notifications.subjectId, march.id));
    expect(deliveries).toEqual([
      { status: "failed", attempts: 3 },
      { status: "failed", attempts: 3 },
    ]);
    // A 4th try never happens.
    await sendPendingEmails(broken, admins());
    expect((await kindsFor(march.id, [adminA])).map((k) => k.kind)).toEqual(["rent_due"]);
    expect(await deliveryProblems(db)).toBeGreaterThanOrEqual(before + 2);
    const res = await call("GET", "/notifications/delivery-problems", admin);
    expect(res.json().count).toBeGreaterThanOrEqual(2);
    const tan = await sessionFor(db, tanId, clock);
    expect((await call("GET", "/notifications/delivery-problems", tan)).statusCode).toBe(404);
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
});
