import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { addDays, businessDate } from "@unitkeeper/shared";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-20 Record a payment and US-21 rent status (FR-RENT-003 to -007) on the tenancy page. The rules themselves
// (status, overpayment, voiding) are the server's and the shared package's, tested there; these check what the
// page shows and sends.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const TEN = "01a00000-0000-7000-8000-0000000000e1";
const today = businessDate(new Date());
const admin = () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "w@example.com", displayName: "Wong", role: "admin", language: "en" },
    csrfToken: "csrf",
  },
});
const state = { remainingSen: 0, daysOverdue: 0, paidSen: 0 };
/** Three months: one paid, one 3 days overdue with RM 1,000 paid, one upcoming. */
const months = (march: object = {}) => [
  {
    id: "m1",
    periodNo: 1,
    dueDate: addDays(today, -34),
    amountSen: 180000,
    isMigrated: false,
    cancelledAt: null,
    ...state,
    status: "paid",
    paidSen: 180000,
    payments: [],
  },
  {
    id: "m2",
    periodNo: 2,
    dueDate: addDays(today, -3),
    amountSen: 180000,
    isMigrated: false,
    cancelledAt: null,
    status: "overdue",
    paidSen: 100000,
    remainingSen: 80000,
    daysOverdue: 3,
    payments: [
      {
        id: "p1",
        amountSen: 100000,
        paidOn: addDays(today, -5),
        method: "cash",
        methodNote: null,
        reference: null,
        receiptFileId: null,
        recordedBy: "Wong",
        createdAt: "2027-03-10T02:00:00Z",
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
      },
    ],
    ...march,
  },
  {
    id: "m3",
    periodNo: 3,
    dueDate: addDays(today, 27),
    amountSen: 180000,
    isMigrated: false,
    cancelledAt: null,
    ...state,
    status: "upcoming",
    remainingSen: 180000,
    payments: [],
  },
];
const tenancy = (periods: object[]) => ({
  id: TEN,
  unitId: "u-1",
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  renterId: "r-1",
  renterName: "Ali bin Abu",
  renterIdMasked: null,
  startDate: addDays(today, -40),
  endDate: addDays(today, 300),
  durationMonths: 12,
  monthlyRentSen: 180000,
  moveOutDate: null,
  status: "active",
  occupantsNote: null,
  notes: null,
  paidUpTo: null,
  renewedFromId: null,
  renewedById: null,
  amendments: [],
  deposits: [],
  createdAt: "2027-01-01T00:00:00Z",
  periods,
});
const routes = (periods: () => object[], extra: Record<string, (body: unknown) => object> = {}) => ({
  "GET /me": admin,
  [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy: tenancy(periods()) } }),
  [`GET /tenancies/${TEN}/agreements`]: () => ({ status: 200, json: { agreements: [] } }),
  [`GET /tenancies/${TEN}/photo-sets`]: () => ({ status: 200, json: { moveIn: [], moveOut: [], max: 60 } }),
  ...extra,
});
const schedule = async () =>
  (await screen.findByRole("heading", { name: "Rent schedule" })).closest("section") as HTMLElement;
const monthButton = (box: HTMLElement, n: number) =>
  within(box).getByRole("button", { name: new RegExp(`Month ${n}`) });

test("TC-RENT-005.5 US-21 each month shows its status; overdue says how many days and what was paid", async () => {
  fakeApi(routes(() => months()));
  renderAt(`/tenancies/${TEN}`);
  const box = await schedule();
  // The window starts at the first month still owed: the overdue one, not the paid one before it.
  await within(box).findByText("Overdue · 3 days");
  expect(within(box).getByText("RM 1,000.00 of RM 1,800.00 paid")).toBeTruthy();
  expect(within(box).getByText("Upcoming")).toBeTruthy();
  expect(within(box).queryByText("Paid")).toBeNull();
});

test("TC-RENT-003.4 record a payment: what's owed filled in, today's date, a preview, sent once with a key", async () => {
  let paid = false;
  const calls = fakeApi(
    routes(
      () => (paid ? months({ status: "paid", paidSen: 180000, remainingSen: 0, daysOverdue: 0 }) : months()),
      {
        "POST /rent-periods/m2/payments": () => {
          paid = true;
          return { status: 201, json: { payment: { id: "p2" }, rentPeriod: {} } };
        },
      },
    ),
  );
  renderAt(`/tenancies/${TEN}`);
  const box = await schedule();
  await within(box).findByText("Overdue · 3 days");
  fireEvent.click(monthButton(box, 2));
  fireEvent.click(within(box).getByRole("button", { name: "Record payment" }));
  expect((within(box).getByLabelText("Amount (RM)") as HTMLInputElement).value).toBe("800.00");
  expect((within(box).getByLabelText("Date paid") as HTMLInputElement).value).toBe(today);
  const save = within(box).getByRole("button", { name: "Save payment" });
  expect(save).toHaveProperty("disabled", true); // no method yet
  fireEvent.change(within(box).getByLabelText("Method"), { target: { value: "duitnow_qr" } });
  fireEvent.change(within(box).getByLabelText(/Reference/), { target: { value: "DN8812" } });
  // The same rule as the server: RM 1,000 + RM 800 pays the month.
  expect(within(box).getByRole("status").textContent).toBe("After this: Paid");
  fireEvent.click(save);
  await waitFor(() => expect(within(box).queryByRole("button", { name: "Save payment" })).toBeNull());
  const sent = calls.find((c) => c.route === "POST /rent-periods/m2/payments")!;
  expect(sent.body).toEqual({
    amountSen: 80000,
    paidOn: today,
    method: "duitnow_qr",
    methodNote: null,
    reference: "DN8812",
  });
  expect(sent.headers["idempotency-key"]).toMatch(/^pay-[0-9a-f]{32}$/);
});

test("TC-RENT-004.3 more than is owed: the page says how much is owed and records it only when confirmed", async () => {
  const calls = fakeApi(
    routes(() => months(), {
      "POST /rent-periods/m2/payments": (body) =>
        (body as { confirmOverpayment?: boolean }).confirmOverpayment
          ? { status: 201, json: { payment: { id: "p3" }, rentPeriod: {} } }
          : { status: 422, json: { error: { code: "OVERPAYMENT", details: { remainingSen: 80000 } } } },
    }),
  );
  renderAt(`/tenancies/${TEN}`);
  const box = await schedule();
  await within(box).findByText("Overdue · 3 days");
  fireEvent.click(monthButton(box, 2));
  fireEvent.click(within(box).getByRole("button", { name: "Record payment" }));
  fireEvent.change(within(box).getByLabelText("Amount (RM)"), { target: { value: "18000" } });
  fireEvent.change(within(box).getByLabelText("Method"), { target: { value: "cash" } });
  fireEvent.click(within(box).getByRole("button", { name: "Save payment" }));
  expect(
    await within(box).findByText(
      "That's more than the RM 800.00 still owed for this month. Record it anyway?",
    ),
  ).toBeTruthy();
  fireEvent.click(within(box).getByRole("button", { name: "Record anyway" }));
  await waitFor(() =>
    expect(calls.filter((c) => c.route === "POST /rent-periods/m2/payments")).toHaveLength(2),
  );
  const [first, second] = calls.filter((c) => c.route === "POST /rent-periods/m2/payments");
  expect(second!.body).toMatchObject({ amountSen: 1_800_000, confirmOverpayment: true });
  // The same submit: the same key.
  expect(second!.headers["idempotency-key"]).toBe(first!.headers["idempotency-key"]);
});

test("TC-RENT-003.5 'Other' needs a note; a date after today is refused before sending", async () => {
  const calls = fakeApi(routes(() => months()));
  renderAt(`/tenancies/${TEN}`);
  const box = await schedule();
  await within(box).findByText("Overdue · 3 days");
  fireEvent.click(monthButton(box, 2));
  fireEvent.click(within(box).getByRole("button", { name: "Record payment" }));
  const save = within(box).getByRole("button", { name: "Save payment" });
  fireEvent.change(within(box).getByLabelText("Method"), { target: { value: "other" } });
  expect(save).toHaveProperty("disabled", true);
  fireEvent.change(within(box).getByLabelText("What was it?"), { target: { value: "Paid to the agent" } });
  expect(save).toHaveProperty("disabled", false);
  fireEvent.change(within(box).getByLabelText("Date paid"), { target: { value: addDays(today, 1) } });
  expect(within(box).getByText("The date can't be after today.")).toBeTruthy();
  expect(save).toHaveProperty("disabled", true);
  expect(calls.some((c) => c.route.startsWith("POST"))).toBe(false);
});

test("TC-RENT-006.2 void a payment entered in error: a reason is needed; it stays listed, marked", async () => {
  let voided = false;
  const voidedPayment = { voidedAt: "2027-03-16T02:00:00Z", voidedBy: "Wong", voidReason: "duplicate" };
  const calls = fakeApi(
    routes(
      () =>
        voided
          ? months({
              status: "overdue",
              paidSen: 0,
              remainingSen: 180000,
              payments: [{ ...months()[1]!.payments[0], ...voidedPayment }],
            })
          : months(),
      {
        "POST /payments/p1/void": () => (
          (voided = true),
          { status: 200, json: { payment: {}, rentPeriod: {} } }
        ),
      },
    ),
  );
  renderAt(`/tenancies/${TEN}`);
  const box = await schedule();
  await within(box).findByText("Overdue · 3 days");
  fireEvent.click(monthButton(box, 2));
  fireEvent.click(within(box).getByRole("button", { name: "Void" }));
  const confirm = within(box).getByRole("button", { name: "Void payment" });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(within(box).getByLabelText("Why void it?"), { target: { value: "duplicate" } });
  fireEvent.click(confirm);
  expect(await within(box).findByText("Voided by Wong: duplicate")).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /payments/p1/void")?.body).toEqual({ reason: "duplicate" });
  // A voided payment offers no more actions.
  expect(within(box).queryByRole("button", { name: "Void" })).toBeNull();
});

test("TC-TEN-009.9 a rent change can only start after the last month with a payment", async () => {
  fakeApi(routes(() => months()));
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: "Change rent" }));
  const from = screen.getByLabelText("From month") as HTMLSelectElement;
  // Month 2 has a payment (not voided): only month 3 onwards.
  expect([...from.querySelectorAll("option")].map((o) => o.value).filter(Boolean)).toEqual(["3"]);
});
