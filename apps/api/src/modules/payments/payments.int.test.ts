import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app.ts";
import { createDb, createPool } from "../../db/client.ts";
import { auditEntries, payments } from "../../db/schema/index.ts";
import { newId } from "../../lib/security.ts";
import { memoryMailer } from "../../mail/mailer.ts";
import { TEST_OPTIONS, fakeClock, seedUser, sessionFor } from "../../test/helpers.ts";

// US-20 Record a payment (FR-RENT-003 to -006, FR-DOC-014) and US-21 rent status (FR-RENT-005/007) against a
// real PostgreSQL. "Today" is 16/03/2027 in Malaysia; tenancies start 15/01/2027 with Jan and Feb paid before
// UnitKeeper, so March (due 15/03) is the first month owed: 1 day overdue.
const url = process.env.DATABASE_URL;

type Month = {
  id: string;
  periodNo: number;
  dueDate: string;
  status: string;
  paidSen: number;
  payments: object[];
};

describe.skipIf(!url)("US-20/21 payments and rent status", () => {
  const pool = createPool(url ?? "");
  const db = createDb(pool);
  const clock = fakeClock(new Date("2027-03-16T02:00:00Z"));
  const app = buildApp({ pool, clock, mailer: memoryMailer(), appUrl: "https://uk.test", ...TEST_OPTIONS });
  let adminId: string;
  let tanId: string;
  let admin: Record<string, string>;
  let tan: Record<string, string>;
  let propertyId: string;
  let renterId: string;

  const call = (method: "GET" | "POST" | "DELETE", path: string, headers: object, payload?: object) =>
    app.inject({ method, url: `/api/v1${path}`, headers: headers as Record<string, string>, payload });
  const pay = (monthId: string, body: object, headers: object = admin) =>
    call("POST", `/rent-periods/${monthId}/payments`, headers, {
      paidOn: "2027-03-16",
      method: "duitnow_qr",
      ...body,
    });
  let n = 0;
  /** A 12-month tenancy at RM 1,800, Jan and Feb 2027 paid before UnitKeeper. */
  const tenancy = async (extra: object = {}) => {
    const unitId = (
      await call("POST", "/units", admin, { propertyId, unitNumber: `P-${++n}-${newId().slice(-4)}` })
    ).json().unit.id;
    return (
      await call("POST", "/tenancies", admin, {
        unitId,
        renterId,
        startDate: "2027-01-15",
        durationMonths: 12,
        monthlyRentSen: 180000,
        paidUpTo: "2027-02",
        ...extra,
      })
    ).json().tenancy as { id: string; periods: Month[] };
  };
  const months = async (tenancyId: string) =>
    (await call("GET", `/tenancies/${tenancyId}`, admin)).json().tenancy.periods as Month[];
  const month = async (tenancyId: string, dueDate: string) =>
    (await months(tenancyId)).find((m) => m.dueDate === dueDate)!;

  beforeAll(async () => {
    adminId = await seedUser(db, "admin", "wong");
    tanId = await seedUser(db, "agent", "tan");
    admin = await sessionFor(db, adminId, clock);
    tan = await sessionFor(db, tanId, clock);
    propertyId = (
      await call("POST", "/properties", admin, { name: `Pay Court ${newId().slice(-8)}`, address: "Jalan 3" })
    ).json().property.id;
    renterId = (
      await call("POST", "/renters", admin, {
        fullName: "Ali bin Abu",
        idType: "nric",
        phone: `014-${String(Date.now()).slice(-8)}`,
      })
    ).json().renter.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  test("TC-RENT-005 each month shows its status: paid before UnitKeeper, overdue by days, upcoming", async () => {
    const t = await tenancy();
    const all = await months(t.id);
    expect(all.slice(0, 4).map((m) => [m.dueDate, m.status])).toEqual([
      ["2027-01-15", "paid"],
      ["2027-02-15", "paid"],
      ["2027-03-15", "overdue"],
      ["2027-04-15", "upcoming"],
    ]);
    expect(all[2]).toMatchObject({ paidSen: 0, remainingSen: 180000, daysOverdue: 1, payments: [] });
  });

  test("TC-RENT-003 US-20 story: RM 1,800 by DuitNow today makes overdue March Paid, recorded and audited", async () => {
    const t = await tenancy();
    const march = await month(t.id, "2027-03-15");
    const res = await pay(march.id, { amountSen: 180000, reference: "DN8812" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      payment: {
        amountSen: 180000,
        paidOn: "2027-03-16",
        method: "duitnow_qr",
        reference: "DN8812",
        recordedBy: "wong",
      },
      rentPeriod: { id: march.id, status: "paid", paidSen: 180000, remainingSen: 0, daysOverdue: 0 },
    });
    expect((await month(t.id, "2027-03-15")).payments).toHaveLength(1);
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(
        and(eq(auditEntries.action, "payment.recorded"), eq(auditEntries.entityId, res.json().payment.id)),
      );
    // No free text in the log: only whether a reference was given.
    expect(entry?.details).toMatchObject({
      tenancyId: t.id,
      periodNo: 3,
      amountSen: 180000,
      reference: true,
    });
  });

  test("TC-RENT-004 part payments: Partial before the due date, Overdue after it with what was paid", async () => {
    const t = await tenancy({ startDate: "2027-01-20", paidUpTo: "2027-02" }); // March due 20/03: not yet late
    const march = await month(t.id, "2027-03-20");
    expect((await pay(march.id, { amountSen: 100000 })).json().rentPeriod).toMatchObject({
      status: "partial",
      paidSen: 100000,
      remainingSen: 80000,
    });
    // On 21/03 it is overdue, still showing what was paid. (A jump of days ends sessions: sign in again.)
    const signIn = async () => {
      admin = await sessionFor(db, adminId, clock);
    };
    clock.advance(5 * 86_400_000);
    await signIn();
    try {
      expect(await month(t.id, "2027-03-20")).toMatchObject({
        status: "overdue",
        paidSen: 100000,
        daysOverdue: 1,
      });
    } finally {
      clock.advance(-5 * 86_400_000);
      await signIn();
    }
    // The rest in a second payment: Paid.
    expect((await pay(march.id, { amountSen: 80000, method: "cash" })).json().rentPeriod.status).toBe("paid");
  });

  test("TC-RENT-004.2 more than is owed: warned with what is owed (422), recorded once confirmed", async () => {
    const t = await tenancy();
    const march = await month(t.id, "2027-03-15");
    const over = await pay(march.id, { amountSen: 1_800_000 });
    expect(over.statusCode).toBe(422);
    expect(over.json().error).toMatchObject({ code: "OVERPAYMENT", details: { remainingSen: 180000 } });
    expect((await month(t.id, "2027-03-15")).payments).toEqual([]);
    const confirmed = await pay(march.id, { amountSen: 1_800_000, confirmOverpayment: true });
    expect(confirmed.statusCode).toBe(201);
    expect(confirmed.json().rentPeriod).toMatchObject({
      status: "paid",
      paidSen: 1_800_000,
      remainingSen: 0,
    });
  });

  test("TC-RENT-003.2 refused: a future date, 'Other' without a note, a cancelled month, a month paid before", async () => {
    const t = await tenancy();
    const march = await month(t.id, "2027-03-15");
    const future = await pay(march.id, { amountSen: 1000, paidOn: "2027-03-17" });
    expect(future.json().error.details.fields).toEqual([{ path: "paidOn", code: "future" }]);
    expect((await pay(march.id, { amountSen: 1000, method: "other" })).statusCode).toBe(400);
    expect((await pay((await month(t.id, "2027-01-15")).id, { amountSen: 1000 })).json().error.code).toBe(
      "PERIOD_PAID_BEFORE",
    );
    // A move-out at the end of April cancels May onwards.
    await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-04-30" });
    expect((await pay((await month(t.id, "2027-05-15")).id, { amountSen: 1000 })).json().error.code).toBe(
      "PERIOD_CANCELLED",
    );
    expect((await pay(newId(), { amountSen: 1000 })).statusCode).toBe(404);
  });

  test("TC-RENT-006 a payment entered in error is voided with a reason: kept, left out, status back, audited", async () => {
    const t = await tenancy();
    const march = await month(t.id, "2027-03-15");
    const { payment } = (await pay(march.id, { amountSen: 180000 })).json();
    const voided = await call("POST", `/payments/${payment.id}/void`, admin, { reason: "duplicate" });
    expect(voided.statusCode).toBe(200);
    expect(voided.json()).toMatchObject({
      payment: { id: payment.id, voidReason: "duplicate", voidedBy: "wong" },
      rentPeriod: { status: "overdue", paidSen: 0, daysOverdue: 1 },
    });
    // Still on record, marked.
    expect((await month(t.id, "2027-03-15")).payments).toMatchObject([
      { id: payment.id, voidReason: "duplicate" },
    ]);
    expect((await db.select().from(payments).where(eq(payments.id, payment.id))).length).toBe(1);
    expect(
      (await call("POST", `/payments/${payment.id}/void`, admin, { reason: "again" })).json().error.code,
    ).toBe("ALREADY_VOIDED");
    expect((await call("POST", `/payments/${payment.id}/void`, admin, { reason: " " })).statusCode).toBe(400);
    const [entry] = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "payment.voided"), eq(auditEntries.entityId, payment.id)));
    expect(entry?.details).toMatchObject({ reason: "duplicate", amountSen: 180000 });
  });

  test("TC-RENT-003.3 the same submit sent twice (Idempotency-Key) records one payment", async () => {
    const t = await tenancy();
    const march = await month(t.id, "2027-03-15");
    const key = { ...admin, "idempotency-key": `pay-${newId()}` };
    const [a, b] = await Promise.all([
      pay(march.id, { amountSen: 50000 }, key),
      pay(march.id, { amountSen: 50000 }, key),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json().payment.id).toBe(b.json().payment.id);
    expect((await month(t.id, "2027-03-15")).payments).toHaveLength(1);
    // The same key for another month is a mistake, not a retry.
    const april = await month(t.id, "2027-04-15");
    expect((await pay(april.id, { amountSen: 50000 }, key)).json().error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  test("TC-DOC-014 a receipt photo: re-encoded without EXIF, served to Admins only", async () => {
    const t = await tenancy();
    const { payment } = (await pay((await month(t.id, "2027-03-15")).id, { amountSen: 180000 })).json();
    const photo = await sharp({ create: { width: 30, height: 40, channels: 3, background: "#eee" } })
      .withExif({ IFD0: { Model: "Phone" } })
      .jpeg()
      .toBuffer();
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/payments/${payment.id}/receipt`,
      headers: { ...admin, "content-type": "image/jpeg" },
      payload: photo,
    });
    expect(res.statusCode).toBe(200);
    const fileId = res.json().payment.receiptFileId;
    const served = await app.inject({ method: "GET", url: `/api/v1/files/${fileId}`, headers: admin });
    expect(served.statusCode).toBe(200);
    expect((await sharp(served.rawPayload).metadata()).exif).toBeUndefined();
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/files/${fileId}`, headers: tan })).statusCode,
    ).toBe(404);
  });

  test("TC-DOC-014.2 a voided payment takes no receipt (409 ALREADY_VOIDED)", async () => {
    const t = await tenancy();
    const { payment } = (await pay((await month(t.id, "2027-03-15")).id, { amountSen: 180000 })).json();
    await call("POST", `/payments/${payment.id}/void`, admin, { reason: "duplicate" });
    const photo = await sharp({ create: { width: 30, height: 40, channels: 3, background: "#eee" } })
      .jpeg()
      .toBuffer();
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/payments/${payment.id}/receipt`,
      headers: { ...admin, "content-type": "image/jpeg" },
      payload: photo,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("ALREADY_VOIDED");
  });

  test("TC-TEN-009.8 TC-TEN-006.3 a rent change or move-out can't touch months with payments; void first", async () => {
    const t = await tenancy();
    const april = await month(t.id, "2027-04-15");
    const { payment } = (await pay(april.id, { amountSen: 180000 })).json(); // paid in advance
    const amend = await call("POST", `/tenancies/${t.id}/amendments`, admin, {
      effectivePeriodNo: 4,
      monthlyRentSen: 190000,
    });
    expect(amend.json().error.code).toBe("MONTHS_PAID");
    const close = await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-03-31" });
    expect(close.json().error.code).toBe("PAID_AFTER_MOVE_OUT");
    await call("POST", `/payments/${payment.id}/void`, admin, { reason: "refunded" });
    expect(
      (await call("POST", `/tenancies/${t.id}/close`, admin, { moveOutDate: "2027-03-31" })).statusCode,
    ).toBe(200);
  });

  test("TC-TEN-011.4 CR-008 a tenancy with payments can't be deleted", async () => {
    const t = await tenancy();
    await pay((await month(t.id, "2027-03-15")).id, { amountSen: 180000 });
    const res = await call("DELETE", `/tenancies/${t.id}`, admin);
    expect(res.json().error.code).toBe("TENANCY_HAS_PAYMENTS");
  });

  test("TC-ACL-006.12 CR-006 an Agent can't record, void or attach a receipt: not found, audited", async () => {
    const t = await tenancy();
    const march = await month(t.id, "2027-03-15");
    const { payment } = (await pay(march.id, { amountSen: 1000 })).json();
    const tries = await Promise.all([
      pay(march.id, { amountSen: 1000 }, tan),
      call("POST", `/payments/${payment.id}/void`, tan, { reason: "x" }),
      app.inject({
        method: "POST",
        url: `/api/v1/payments/${payment.id}/receipt`,
        headers: { ...tan, "content-type": "image/jpeg" },
        payload: Buffer.from([0xff, 0xd8, 0xff]),
      }),
    ]);
    expect(tries.map((r) => r.statusCode)).toEqual([404, 404, 404]);
    const denials = await db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.action, "access.denied"), eq(auditEntries.userId, tanId)));
    expect(denials.length).toBeGreaterThanOrEqual(3);
  });
});
