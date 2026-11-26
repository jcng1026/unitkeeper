import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-15 Record deposits (FR-TEN-010, BR-09) against a real PostgreSQL: entries are recorded as typed, refunds are
// noted on the entry, and nothing is ever added up.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("US-15 deposits", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-01-15T02:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let tanId: string;
  let adminId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;
  let propertyId: string;
  let renterId: string;

  const call = (method: "GET" | "POST" | "PATCH", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  let n = 0;
  /** A 12-month tenancy from 15/01/2027 in a new unit. */
  const newTenancy = async () => {
    const unitId = (await call("POST", "/units", admin, { propertyId, unitNumber: `D-${++n}` })).json().unit
      .id;
    return (
      await call("POST", "/tenancies", admin, {
        unitId,
        renterId,
        startDate: "2027-01-15",
        durationMonths: 12,
        monthlyRentSen: 180000,
      })
    ).json().tenancy.id as string;
  };
  const security = {
    type: "security",
    amountReceivedSen: 360000,
    receivedOn: "2027-01-10",
    note: "2 months",
  };
  const utility = { type: "utility", amountReceivedSen: 90000 };
  /** Every key anywhere in a JSON value, to show no total, balance or deduction is ever returned. */
  const keys = (v: unknown): string[] =>
    v && typeof v === "object"
      ? Object.entries(v).flatMap(([k, x]) => [...(Array.isArray(v) ? [] : [k]), ...keys(x)])
      : [];

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
    propertyId = (
      await call("POST", "/properties", admin, {
        name: `Residensi Aman ${newId().slice(-6)}`,
        address: "Jalan 1",
      })
    ).json().property.id;
    const digits = () => String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
    renterId = (
      await call("POST", "/renters", admin, {
        fullName: "Ali bin Abu",
        idType: "nric",
        idNumber: `9001${digits()}`,
        phone: `011-${digits()}`,
      })
    ).json().renter.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-TEN-010.1 two deposits are two separate entries, each with its own note", async () => {
    const id = await newTenancy();
    const first = await call("POST", `/tenancies/${id}/deposits`, admin, security);
    clock.advance(60_000); // entered a minute apart: listed in the order they were added
    const second = await call("POST", `/tenancies/${id}/deposits`, admin, utility);
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(first.json().deposit).toMatchObject({ ...security, refundedAmountSen: null, refundedOn: null });

    const { tenancy } = (await call("GET", `/tenancies/${id}`, admin)).json();
    expect(
      tenancy.deposits.map((d: Record<string, unknown>) => [
        d.type,
        d.amountReceivedSen,
        d.receivedOn,
        d.note,
      ]),
    ).toEqual([
      ["security", 360000, "2027-01-10", "2 months"],
      ["utility", 90000, null, null],
    ]);
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(
        and(eq(auditEntries.action, "deposit.created"), eq(auditEntries.entityId, first.json().deposit.id)),
      );
    expect(entry?.details).toMatchObject({
      tenancyId: id,
      type: "security",
      amountReceivedSen: 360000,
      note: true, // that there is a note, not its text
    });
    expect(JSON.stringify(entry?.details)).not.toContain("2 months");
  });

  test("TC-TEN-010.2 no total, balance or deduction is returned anywhere", async () => {
    const id = await newTenancy();
    await call("POST", `/tenancies/${id}/deposits`, admin, security);
    const added = await call("POST", `/tenancies/${id}/deposits`, admin, utility);
    const refunded = await call("PATCH", `/deposits/${added.json().deposit.id}`, admin, {
      ...utility,
      refundedAmountSen: 50000,
    });
    const tenancy = await call("GET", `/tenancies/${id}`, admin);
    const all = [added, refunded, tenancy].flatMap((r) => keys(r.json()));
    expect(all.filter((k) => /total|balance|deduct|sum|outstanding/i.test(k))).toEqual([]);
  });

  test("TC-TEN-010.3 the refund at move-out is saved on that entry, and audited as a change", async () => {
    const id = await newTenancy();
    await call("POST", `/tenancies/${id}/close`, admin, { moveOutDate: "2027-10-14" });
    const { deposit } = (await call("POST", `/tenancies/${id}/deposits`, admin, security)).json();
    // The refund is recorded once it has been paid back: on the day after move-out.
    clock.advance(new Date("2027-10-15T02:00:00Z").getTime() - clock.now().getTime());
    const later = await sessionFor(db, adminId, clock);
    const res = await call("PATCH", `/deposits/${deposit.id}`, later, {
      ...security,
      refundedAmountSen: 320000,
      refundedOn: "2027-10-15",
      refundNote: "RM 400 for wall repair",
    });
    clock.advance(new Date("2027-01-15T02:00:00Z").getTime() - clock.now().getTime());
    expect(res.statusCode).toBe(200);
    expect(res.json().deposit).toMatchObject({
      ...security,
      refundedAmountSen: 320000,
      refundedOn: "2027-10-15",
      refundNote: "RM 400 for wall repair",
    });
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "deposit.updated"), eq(auditEntries.entityId, deposit.id)));
    expect(entry?.details).toEqual({
      tenancyId: id,
      changes: {
        refundedAmountSen: { from: null, to: 320000 },
        refundedOn: { from: null, to: "2027-10-15" },
        // Whether there is a note, never its text (it may hold renter details, and the log is kept for good).
        refundNote: { from: false, to: true },
      },
    });
  });

  test("TC-TEN-010.6 a deposit can't be received or refunded after today (Malaysia)", async () => {
    const id = await newTenancy();
    const early = await call("POST", `/tenancies/${id}/deposits`, admin, {
      ...security,
      receivedOn: "2027-01-16",
    });
    expect(early.statusCode).toBe(400);
    expect(early.json().error.details.fields).toEqual([{ path: "receivedOn", code: "future" }]);
    const { deposit } = (await call("POST", `/tenancies/${id}/deposits`, admin, security)).json();
    const refund = await call("PATCH", `/deposits/${deposit.id}`, admin, {
      ...security,
      refundedAmountSen: 0,
      refundedOn: "2027-10-15",
    });
    expect(refund.json().error.details.fields).toEqual([{ path: "refundedOn", code: "future" }]);
    // Today is fine.
    const today = await call("PATCH", `/deposits/${deposit.id}`, admin, {
      ...security,
      refundedAmountSen: 0,
      refundedOn: "2027-01-15",
    });
    expect(today.statusCode).toBe(200);
  });

  test("TC-TEN-010.4 a refund of 0 is allowed; a refund date or note needs the amount; bad input is refused", async () => {
    const id = await newTenancy();
    const { deposit } = (await call("POST", `/tenancies/${id}/deposits`, admin, utility)).json();
    const nothing = await call("PATCH", `/deposits/${deposit.id}`, admin, {
      ...utility,
      refundedAmountSen: 0,
      refundNote: "Kept for unpaid bills",
    });
    expect(nothing.json().deposit.refundedAmountSen).toBe(0);

    const tries = await Promise.all([
      call("PATCH", `/deposits/${deposit.id}`, admin, { ...utility, refundedOn: "2027-10-15" }),
      call("POST", `/tenancies/${id}/deposits`, admin, { ...utility, amountReceivedSen: -1 }),
      call("POST", `/tenancies/${id}/deposits`, admin, { ...utility, type: "pet" }),
      call("POST", `/tenancies/${id}/deposits`, admin, { ...utility, total: 90000 }),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([400, 400, 400, 400]);
    expect(tries[0]?.json().error.details.fields).toEqual([{ path: "refundedAmountSen", code: "custom" }]);
    // The refused change left the entry as it was.
    const { tenancy } = (await call("GET", `/tenancies/${id}`, admin)).json();
    expect(tenancy.deposits[0]).toMatchObject({ refundedAmountSen: 0, refundedOn: null });
  });

  test("TC-TEN-010.5 an unknown tenancy or deposit is not found", async () => {
    const tries = await Promise.all([
      call("POST", `/tenancies/${newId()}/deposits`, admin, utility),
      call("PATCH", `/deposits/${newId()}`, admin, utility),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404]);
  });

  test("TC-ACL-006.5 CR-006 an Agent can't add or edit deposits, and the attempt is audited", async () => {
    const id = await newTenancy();
    const { deposit } = (await call("POST", `/tenancies/${id}/deposits`, admin, utility)).json();
    const tries = await Promise.all([
      call("POST", `/tenancies/${id}/deposits`, tan, utility),
      call("PATCH", `/deposits/${deposit.id}`, tan, { ...utility, refundedAmountSen: 0 }),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404]);
    const { tenancy } = (await call("GET", `/tenancies/${id}`, admin)).json();
    expect(tenancy.deposits).toHaveLength(1);
    expect(tenancy.deposits[0].refundedAmountSen).toBeNull();
    const denials = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, tanId)));
    expect(denials.length).toBeGreaterThanOrEqual(2);
  });
});
