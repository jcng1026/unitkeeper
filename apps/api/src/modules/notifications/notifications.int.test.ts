import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";
import { PAGE_SIZE, activeAdmins, notify } from "./service.ts";

// US-26 Notification centre (FR-NOT-013/014) against a real PostgreSQL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-26 notifications", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-03-16T01:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let tanId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;

  const call = (method: "GET" | "POST", path: string, headers: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string> });
  const rent = (subjectId: string, forDate = "2027-03-16") => ({
    kind: "rent_overdue",
    subjectId,
    forDate,
    params: {
      propertyName: "Residensi Aman",
      unitNumber: "B-12-3",
      amountSen: 180000,
      dueDate: "2027-03-15",
      daysOverdue: 1,
    },
    link: "/tenancies/00000000-0000-7000-8000-000000000001",
  });

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-NOT-014 US-26 story: 3 unread show a count of 3; opening one marks it read; all can be marked read", async () => {
    // A user of their own: rent reminders (US-22) only ever go to Admins, so nothing else lands in this list
    // while other test files run at the same time.
    const userId = await seedUser(db, "agent", "chan");
    const user = await sessionFor(db, userId, clock);
    for (let i = 0; i < 3; i++) {
      await notify(db, [userId], rent(newId()));
      clock.advance(1000);
    }
    expect((await call("GET", "/notifications/unread-count", user)).json()).toEqual({ count: 3 });
    const list = (await call("GET", "/notifications", user)).json();
    expect(list.notifications).toHaveLength(3);
    // Newest first, with what the message needs and where it opens.
    const [newest] = list.notifications;
    expect(newest).toMatchObject({
      kind: "rent_overdue",
      readAt: null,
      params: { unitNumber: "B-12-3", daysOverdue: 1 },
    });
    expect(Date.parse(newest.createdAt)).toBeGreaterThan(Date.parse(list.notifications[2].createdAt));

    const read = await call("POST", `/notifications/${newest.id}/read`, user);
    expect(read.json().notification.readAt).not.toBeNull();
    expect((await call("GET", "/notifications/unread-count", user)).json()).toEqual({ count: 2 });
    expect((await call("GET", "/notifications?unread=true", user)).json().notifications).toHaveLength(2);
    expect((await call("POST", "/notifications/read-all", user)).json()).toEqual({ marked: 2 });
    expect((await call("GET", "/notifications/unread-count", user)).json()).toEqual({ count: 0 });
  });

  test("TC-NOT-013 the same reminder for the same subject, user and day is stored once, even if sent again", async () => {
    const subject = newId();
    const first = await notify(db, [adminId, tanId], rent(subject));
    expect(first).toHaveLength(2);
    // A run that repeats (a restart): nothing new, and nothing returned to deliver again.
    expect(await notify(db, [adminId, tanId], rent(subject))).toEqual([]);
    // The next day is a new reminder.
    expect(await notify(db, [adminId], rent(subject, "2027-03-17"))).toHaveLength(1);
  });

  test("TC-NOT-014.2 each user reaches only their own: someone else's is not found", async () => {
    const [mine] = await notify(db, [tanId], rent(newId()));
    const adminsOwn = (await call("GET", "/notifications", admin)).json().notifications;
    expect(adminsOwn.some((n: { id: string }) => n.id === mine!.id)).toBe(false);
    expect((await call("POST", `/notifications/${mine!.id}/read`, admin)).statusCode).toBe(404);
    // The Agent sees and reads their own.
    expect((await call("POST", `/notifications/${mine!.id}/read`, tan)).statusCode).toBe(200);
  });

  test("TC-NOT-014.3 long lists come a page at a time, newest first", async () => {
    const userId = await seedUser(db, "agent", "lim");
    const lim = await sessionFor(db, userId, clock);
    for (let i = 0; i < PAGE_SIZE + 2; i++) {
      await notify(db, [userId], rent(newId()));
      clock.advance(1000);
    }
    const first = (await call("GET", "/notifications", lim)).json();
    expect([first.notifications.length, first.more]).toEqual([PAGE_SIZE, true]);
    const last = first.notifications.at(-1);
    const second = (
      await call(
        "GET",
        `/notifications?before=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}`,
        lim,
      )
    ).json();
    expect([second.notifications.length, second.more]).toEqual([2, false]);
  });

  test("TC-NOT-014.8 notifications made at the same moment are neither skipped nor repeated across pages", async () => {
    const userId = await seedUser(db, "agent", "ong");
    const ong = await sessionFor(db, userId, clock);
    // One transaction, as a reminder run makes them: all share one created_at.
    await db.transaction(async (tx) => {
      for (let i = 0; i < PAGE_SIZE + 2; i++) await notify(tx, [userId], rent(newId()));
    });
    const first = (await call("GET", "/notifications", ong)).json();
    const last = first.notifications.at(-1);
    const second = (
      await call(
        "GET",
        `/notifications?before=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}`,
        ong,
      )
    ).json();
    const ids = [...first.notifications, ...second.notifications].map((n: { id: string }) => n.id);
    expect(ids).toHaveLength(PAGE_SIZE + 2);
    expect(new Set(ids).size).toBe(PAGE_SIZE + 2);
  });

  test("TC-NOT-004 FR-NOT-004 rent reminders go to every active Admin, never to Agents", async () => {
    const admins = await activeAdmins(db);
    expect(admins).toContain(adminId);
    expect(admins).not.toContain(tanId);
  });

  test("TC-NOT-014.4 the list needs a session", async () => {
    expect((await call("GET", "/notifications", {})).statusCode).toBe(401);
  });
});
