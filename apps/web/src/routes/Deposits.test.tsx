import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-15 Record deposits (FR-TEN-010, BR-09), on the tenancy page. The rules are the server's (tested there);
// these tests check the form sends what was typed and the page shows the entries, never a total.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const TEN = "01a00000-0000-7000-8000-0000000000d1";
const DEP = "01a00000-0000-7000-8000-0000000000e1";
const admin = () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "wong@example.com", displayName: "Wong", role: "admin", language: "en" },
    csrfToken: "csrf",
  },
});
const deposit = (extra: object = {}) => ({
  id: DEP,
  tenancyId: TEN,
  type: "security",
  amountReceivedSen: 360000,
  receivedOn: "2025-01-10",
  note: "2 months",
  refundedAmountSen: null,
  refundedOn: null,
  refundNote: null,
  createdAt: "x",
  updatedAt: "x",
  ...extra,
});
const tenancy = (deposits: object[]) => ({
  id: TEN,
  unitId: "u-1",
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  renterId: "r-1",
  renterName: "Ali bin Abu",
  renterIdMasked: "******-**-5678",
  startDate: "2025-01-15",
  endDate: "2025-12-14",
  durationMonths: 11,
  monthlyRentSen: 180000,
  moveOutDate: "2025-10-14",
  status: "closed",
  occupantsNote: null,
  notes: null,
  paidUpTo: null,
  renewedFromId: null,
  renewedById: null,
  amendments: [],
  deposits,
  createdAt: "2027-01-01T00:00:00Z",
  periods: [],
});

test("TC-TEN-010.1 add: sends what was typed; entries are listed separately with their notes", async () => {
  let saved: object[] = [];
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy: tenancy(saved) } }),
    [`POST /tenancies/${TEN}/deposits`]: () => {
      saved = [
        deposit(),
        deposit({ id: "e2", type: "utility", amountReceivedSen: 90000, receivedOn: null, note: null }),
      ];
      return { status: 201, json: { deposit: deposit() } };
    },
  });
  renderAt(`/tenancies/${TEN}`);
  // A closed tenancy still takes deposits: refunds are settled after the renter leaves.
  expect(await screen.findByText("No deposits recorded.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add deposit" }));
  // Adding an entry doesn't ask about refunds yet.
  expect(screen.queryByLabelText("Amount refunded (RM)")).toBeNull();
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "security" } });
  fireEvent.change(screen.getByLabelText("Amount received (RM)"), { target: { value: "3,600" } });
  fireEvent.change(screen.getByLabelText(/^Date received/), { target: { value: "2025-01-10" } });
  fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: "2 months" } });
  fireEvent.click(screen.getByRole("button", { name: "Save deposit" }));

  expect(await screen.findByText("Security deposit · RM 3,600.00")).toBeTruthy();
  expect(screen.getByText("Received 10/01/2025 · “2 months”")).toBeTruthy();
  expect(screen.getByText("Utility deposit · RM 900.00")).toBeTruthy();
  expect(calls.find((c) => c.route === `POST /tenancies/${TEN}/deposits`)?.body).toEqual({
    type: "security",
    amountReceivedSen: 360000,
    receivedOn: "2025-01-10",
    note: "2 months",
  });
});

test("TC-TEN-010.3 refund: saved on that entry and shown under it; no total anywhere (TC-TEN-010.2)", async () => {
  let refunded = false;
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({
      status: 200,
      json: {
        tenancy: tenancy([
          refunded
            ? deposit({
                refundedAmountSen: 320000,
                refundedOn: "2025-10-15",
                refundNote: "RM 400 for wall repair",
              })
            : deposit(),
          deposit({ id: "e2", type: "utility", amountReceivedSen: 90000, receivedOn: null, note: null }),
        ]),
      },
    }),
    [`PATCH /deposits/${DEP}`]: () => {
      refunded = true;
      return { status: 200, json: { deposit: deposit() } };
    },
  });
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: "Edit Security deposit" }));
  // The entry's own values are filled in.
  expect((screen.getByLabelText("Amount received (RM)") as HTMLInputElement).value).toBe("3600.00");
  fireEvent.change(screen.getByLabelText("Amount refunded (RM)"), { target: { value: "3,200" } });
  fireEvent.change(screen.getByLabelText("Refund date"), { target: { value: "2025-10-15" } });
  fireEvent.change(screen.getByLabelText(/^Refund note/), { target: { value: "RM 400 for wall repair" } });
  fireEvent.click(screen.getByRole("button", { name: "Save deposit" }));

  expect(
    await screen.findByText("Refunded RM 3,200.00 on 15/10/2025 · “RM 400 for wall repair”"),
  ).toBeTruthy();
  expect(calls.find((c) => c.route === `PATCH /deposits/${DEP}`)?.body).toEqual({
    type: "security",
    amountReceivedSen: 360000,
    receivedOn: "2025-01-10",
    note: "2 months",
    refundedAmountSen: 320000,
    refundedOn: "2025-10-15",
    refundNote: "RM 400 for wall repair",
  });
  // BR-09: RM 3,600 + RM 900 = RM 4,500 and RM 400 kept are never worked out.
  expect(document.body.textContent).not.toMatch(/total|balance|deduct|4,500|400\.00/i);
});

test("TC-TEN-010.4 a refund date without the amount is explained; a refund that isn't an amount can't be saved", async () => {
  fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy: tenancy([deposit()]) } }),
    [`PATCH /deposits/${DEP}`]: () => ({
      status: 400,
      json: {
        error: {
          code: "VALIDATION_FAILED",
          details: { fields: [{ path: "refundedAmountSen", code: "custom" }] },
        },
      },
    }),
  });
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: "Edit Security deposit" }));
  // While a form is open, no other one can be opened (what was typed would be lost).
  expect(screen.queryByRole("button", { name: "Add deposit" })).toBeNull();
  // Text that isn't an amount is never sent: it would arrive as null and clear the refund.
  fireEvent.change(screen.getByLabelText("Amount refunded (RM)"), { target: { value: "3,2OO" } });
  expect((screen.getByRole("button", { name: "Save deposit" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Amount refunded (RM)"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Refund date"), { target: { value: "2025-10-15" } });
  fireEvent.click(screen.getByRole("button", { name: "Save deposit" }));
  expect(
    await screen.findByText("Enter the amount refunded (0 if none) before a refund date or note"),
  ).toBeTruthy();
});

test("TC-TEN-010.7 a deposit date after today is refused in the form and not sent", async () => {
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy: tenancy([]) } }),
  });
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: "Add deposit" }));
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "security" } });
  fireEvent.change(screen.getByLabelText("Amount received (RM)"), { target: { value: "3,600" } });
  fireEvent.change(screen.getByLabelText(/^Date received/), { target: { value: "2099-01-10" } });
  fireEvent.click(screen.getByRole("button", { name: "Save deposit" }));
  expect(await screen.findByText("The date can't be after today.")).toBeTruthy();
  expect(calls.some((c) => c.route === `POST /tenancies/${TEN}/deposits`)).toBe(false);
});
