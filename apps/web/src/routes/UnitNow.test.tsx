import { screen, within } from "@testing-library/react";
import { businessDate } from "@unitkeeper/shared";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-10 (FR-PROP-008, first part): the unit page's "now" card for Admins: who lives here, this month's rent,
// or the next tenancy, or none. Tenancy status comes from the server (tested there).

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const UNIT = "01a00000-0000-7000-8000-0000000000c1";
const ALI = "01a00000-0000-7000-8000-0000000000a1";
const admin = () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "wong@example.com", displayName: "Wong", role: "admin", language: "en" },
    csrfToken: "csrf",
  },
});
const unit = {
  id: UNIT,
  propertyId: "p1",
  propertyName: "Residensi Aman",
  unitNumber: "B-12-3",
  floor: null,
  type: null,
  bedrooms: null,
  bathrooms: null,
  builtUpSqft: null,
  furnishing: null,
  askingRentSen: 150000,
  notes: null,
  status: "occupied",
  statusChangedAt: "2027-03-01T00:00:00Z",
  statusOptions: ["notice_given"],
};
const tenancy = (id: string, status: string, startDate: string, endDate: string) => ({
  id,
  unitId: UNIT,
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  renterId: ALI,
  renterName: "Ali bin Abu",
  renterIdMasked: "******-**-5678",
  startDate,
  endDate,
  durationMonths: 12,
  monthlyRentSen: 150000,
  moveOutDate: null,
  status,
});
// "This month" is the real one: the card uses today's date in Malaysia.
const today = businessDate(new Date());
const dueThisMonth = `${today.slice(0, 7)}-15`;
const routes = (
  tenancies: object[],
  extra: Record<string, () => { status: number; json?: unknown }> = {},
) => ({
  "GET /me": admin,
  [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
  [`GET /tenancies?unitId=${UNIT}`]: () => ({ status: 200, json: { tenancies } }),
  [`GET /units/${UNIT}/status-history`]: () => ({ status: 200, json: { history: [] } }),
  ...extra,
});
const card = async () =>
  (await screen.findByText(/^(Lives here now|Next tenancy|No tenancy:)/)).closest(".now-card") as HTMLElement;

test("US-10 who lives here now, their dates and rent, and this month's due date — at the top", async () => {
  const current = tenancy("t1", "active", "2027-01-15", "2028-01-14");
  fakeApi(
    routes([tenancy("t2", "upcoming", "2028-01-15", "2029-01-14"), current], {
      "GET /tenancies/t1": () => ({
        status: 200,
        json: {
          tenancy: {
            ...current,
            occupantsNote: null,
            notes: null,
            createdAt: "2027-01-01T00:00:00Z",
            periods: [{ id: "p", periodNo: 3, dueDate: dueThisMonth, amountSen: 150000, cancelledAt: null }],
          },
        },
      }),
    }),
  );
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(within(now).getByText("Lives here now")).toBeTruthy();
  expect(
    within(now)
      .getByRole("link", { name: /Ali bin Abu/ })
      .getAttribute("href"),
  ).toBe(`/renters/${ALI}`);
  expect(within(now).getByText("15/01/2027 – 14/01/2028 · RM 1,500.00")).toBeTruthy();
  const [y, m] = today.split("-");
  expect(await within(now).findByText(`This month's rent: RM 1,500.00, due 15/${m}/${y}`)).toBeTruthy();
  expect(within(now).getByRole("link", { name: "Open tenancy" }).getAttribute("href")).toBe("/tenancies/t1");
  // It comes before the unit's details.
  const details = screen.getByRole("heading", { name: "Details" });
  expect(now.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("past its end date without a move-out, the renter still counts as living here", async () => {
  fakeApi(
    routes([tenancy("t1", "expired", "2025-01-15", "2026-01-14")], {
      "GET /tenancies/t1": () => ({ status: 404 }),
    }),
  );
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(within(now).getByText("Lives here now")).toBeTruthy();
  expect(within(now).getByText("Expired")).toBeTruthy();
});

test("only a future tenancy: shown as the next one, and no schedule is fetched", async () => {
  const calls = fakeApi(routes([tenancy("t2", "upcoming", "2099-01-15", "2100-01-14")]));
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(within(now).getByText("Next tenancy")).toBeTruthy();
  expect(within(now).queryByText(/This month's rent/)).toBeNull();
  expect(calls.some((c) => c.route.startsWith("GET /tenancies/"))).toBe(false);
});

test("no tenancy at all: said plainly, with 'New tenancy'", async () => {
  fakeApi(routes([]));
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(within(now).getByText("No tenancy: nobody lives here and nobody is due to move in.")).toBeTruthy();
  expect(within(now).getByRole("link", { name: "New tenancy" }).getAttribute("href")).toBe(
    `/units/${UNIT}/tenancies/new`,
  );
});

test("a move-out recorded for a later date: the renter still lives here until then", async () => {
  // Started long ago (the card compares with the real today), leaving far in the future.
  const closing = { ...tenancy("t1", "closed", "2020-01-15", "2100-01-14"), moveOutDate: "2099-09-30" };
  fakeApi(routes([closing], { "GET /tenancies/t1": () => ({ status: 404 }) }));
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(within(now).getByText("Lives here now")).toBeTruthy();
  expect(within(now).getByText("Moving out 30/09/2099")).toBeTruthy();
});
