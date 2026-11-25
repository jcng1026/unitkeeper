import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-14 Close, renew and amend (FR-TEN-006, -008, -009), on the tenancy page. The rules are the server's
// (tested there); these tests check the forms send the right thing and the page shows the result.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const TEN = "01a00000-0000-7000-8000-0000000000d1";
const NEXT = "01a00000-0000-7000-8000-0000000000d2";
const admin = () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "wong@example.com", displayName: "Wong", role: "admin", language: "en" },
    csrfToken: "csrf",
  },
});
const period = (n: number, extra: object = {}) => ({
  id: `p${n}`,
  periodNo: n,
  dueDate: `2099-${String(n).padStart(2, "0")}-15`,
  amountSen: 180000,
  isMigrated: false,
  cancelledAt: null,
  ...extra,
});
const tenancy = (extra: object = {}) => ({
  id: TEN,
  unitId: "u-1",
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  renterId: "r-1",
  renterName: "Ali bin Abu",
  renterIdMasked: "******-**-5678",
  startDate: "2099-01-15",
  endDate: "2099-12-14",
  durationMonths: 11,
  monthlyRentSen: 180000,
  moveOutDate: null,
  status: "upcoming",
  occupantsNote: null,
  notes: null,
  paidUpTo: null,
  renewedFromId: null,
  renewedById: null,
  amendments: [],
  deposits: [],
  createdAt: "2027-01-01T00:00:00Z",
  periods: Array.from({ length: 11 }, (_, i) => period(i + 1, i < 2 ? { isMigrated: true } : {})),
  ...extra,
});

test("TC-TEN-006.2 move-out: says how many months it cancels, sends the date, then shows the result", async () => {
  let closed = false;
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({
      status: 200,
      json: {
        tenancy: closed
          ? tenancy({
              status: "closed",
              moveOutDate: "2099-09-30",
              periods: tenancy().periods.map((p) => (p.periodNo >= 10 ? { ...p, cancelledAt: "x" } : p)),
            })
          : tenancy(),
      },
    }),
    [`POST /tenancies/${TEN}/close`]: () => {
      closed = true;
      return { status: 200, json: { tenancy: tenancy() } };
    },
  });
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: "Record move-out" }));
  fireEvent.change(screen.getByLabelText("Move-out date (the day the renter leaves)"), {
    target: { value: "2099-09-30" },
  });
  expect(screen.getByText(/^2 months due after this date will be cancelled/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save move-out" }));

  expect(await screen.findByText("30/09/2099")).toBeTruthy(); // "Moved out"
  expect(calls.find((c) => c.route === `POST /tenancies/${TEN}/close`)?.body).toEqual({
    moveOutDate: "2099-09-30",
  });
  // CR-009: the schedule shows the next months; the cancelled ones are in the full list.
  fireEvent.click(screen.getByRole("button", { name: "Show all 11 months" }));
  expect(screen.getAllByText(/Cancelled \(moved out\)/)).toHaveLength(2);
  // Closed: no more actions.
  expect(screen.queryByRole("button", { name: "Record move-out" })).toBeNull();
});

test("TC-TEN-008.2 renew: starts the day after the end, last rent pre-filled, opens the new tenancy", async () => {
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy: tenancy() } }),
    [`POST /tenancies/${TEN}/renew`]: () => ({
      status: 201,
      json: { tenancy: tenancy({ id: NEXT, startDate: "2099-12-15", renewedFromId: TEN }) },
    }),
    [`GET /tenancies/${NEXT}`]: () => ({
      status: 200,
      json: { tenancy: tenancy({ id: NEXT, startDate: "2099-12-15", renewedFromId: TEN }) },
    }),
  });
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: "Renew" }));
  expect(screen.getByText("The renewal starts 15/12/2099, the day after this tenancy ends.")).toBeTruthy();
  expect((screen.getByLabelText("Monthly rent (RM)") as HTMLInputElement).value).toBe("1800.00");
  fireEvent.change(screen.getByLabelText("Monthly rent (RM)"), { target: { value: "1,900" } });
  fireEvent.click(screen.getByRole("button", { name: "Save renewal" }));

  expect(await screen.findByRole("link", { name: "← The tenancy this renews" })).toBeTruthy();
  expect(calls.find((c) => c.route === `POST /tenancies/${TEN}/renew`)?.body).toEqual({
    durationMonths: 11,
    monthlyRentSen: 190000,
  });
});

test("TC-TEN-009.2 change rent: months already paid can't be picked; a refusal is explained", async () => {
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy: tenancy() } }),
    [`POST /tenancies/${TEN}/amendments`]: () => ({
      status: 409,
      json: { error: { code: "AMENDMENT_EXISTS" } },
    }),
  });
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: "Change rent" }));
  const from = screen.getByLabelText("From month") as HTMLSelectElement;
  const months = [...from.querySelectorAll("option")].map((o) => o.value).filter(Boolean);
  expect(months).toEqual(["3", "4", "5", "6", "7", "8", "9", "10", "11"]); // months 1–2 were paid before
  fireEvent.change(from, { target: { value: "7" } });
  fireEvent.change(screen.getByLabelText("New monthly rent (RM)"), { target: { value: "1,900" } });
  fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "Agreed increase" } });
  fireEvent.click(screen.getByRole("button", { name: "Save rent change" }));

  expect(await screen.findByText("There is already a rent change from that month.")).toBeTruthy();
  expect(calls.find((c) => c.route === `POST /tenancies/${TEN}/amendments`)?.body).toEqual({
    effectivePeriodNo: 7,
    monthlyRentSen: 190000,
    reason: "Agreed increase",
  });
});

test("TC-TEN-008.4 a renewed tenancy links to its renewal and offers no second 'Renew'; rent changes are listed", async () => {
  fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({
      status: 200,
      json: {
        tenancy: tenancy({
          renewedById: NEXT,
          amendments: [
            {
              id: "a1",
              effectivePeriodNo: 7,
              monthlyRentSen: 190000,
              reason: "Agreed increase",
              createdAt: "x",
              createdBy: "Wong",
            },
          ],
        }),
      },
    }),
  });
  renderAt(`/tenancies/${TEN}`);
  expect(
    (await screen.findByRole("link", { name: "Renewed: open the next tenancy →" })).getAttribute("href"),
  ).toBe(`/tenancies/${NEXT}`);
  expect(screen.queryByRole("button", { name: "Renew" })).toBeNull();
  expect(screen.getByText("RM 1,900.00 from month 7 (15/07/2099)")).toBeTruthy();
  expect(screen.getByText("Wong · “Agreed increase”")).toBeTruthy();
});
