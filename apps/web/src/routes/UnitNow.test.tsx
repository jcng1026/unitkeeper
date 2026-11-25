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
  (await screen.findByText(/^(Lives here now|Next tenancy|.+ since \d)/)).closest(".now-card") as HTMLElement;
/** The unit with another status (the shared one is Occupied). */
const withStatus = (status: string) => ({
  [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit: { ...unit, status, statusOptions: [] } } }),
});

test("TC-PROP-008.3 US-10 who lives here now, their dates and rent, and this month's due date — at the top", async () => {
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

test("TC-PROP-008.4 past its end date without a move-out, the renter still counts as living here", async () => {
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

test("TC-PROP-008.5 only a future tenancy: shown as the next one, and no schedule is fetched", async () => {
  const calls = fakeApi(routes([tenancy("t2", "upcoming", "2099-01-15", "2100-01-14")]));
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(within(now).getByText("Next tenancy")).toBeTruthy();
  expect(within(now).queryByText(/This month's rent/)).toBeNull();
  // The schedule (GET /tenancies/:id) isn't fetched; the agreement and photo-set lists are (US-10).
  expect(calls.some((c) => c.route === "GET /tenancies/t2")).toBe(false);
});

test("TC-PROP-008.6 no tenancy at all: empty since when, the asking rent, and 'New tenancy' as the main button", async () => {
  fakeApi(routes([], withStatus("vacant")));
  renderAt(`/units/${UNIT}`);
  const now = await card();
  // CR-009: since when the unit has been vacant, and what it asks.
  expect(within(now).getByText("Empty since 01/03/2027")).toBeTruthy();
  expect(within(now).getByText("Asking RM 1,500.00")).toBeTruthy();
  expect(within(now).getByRole("link", { name: "New tenancy" }).getAttribute("href")).toBe(
    `/units/${UNIT}/tenancies/new`,
  );
});

test('TC-LAY-010 no tenancy, but not Vacant: the card names the status and its date, not "empty since"', async () => {
  // The date is the last status change: for a Reserved unit it says when it was reserved, not when it emptied.
  fakeApi(routes([], withStatus("reserved")));
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(within(now).getByText("Reserved since 01/03/2027")).toBeTruthy();
  expect(within(now).queryByText(/^Empty since/)).toBeNull();
});

test("TC-PROP-008.7 a move-out recorded for a later date: the renter still lives here until then", async () => {
  // Started long ago (the card compares with the real today), leaving far in the future.
  const closing = { ...tenancy("t1", "closed", "2020-01-15", "2100-01-14"), moveOutDate: "2099-09-30" };
  fakeApi(routes([closing], { "GET /tenancies/t1": () => ({ status: 404 }) }));
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(within(now).getByText("Lives here now")).toBeTruthy();
  expect(within(now).getByText("Moving out 30/09/2099")).toBeTruthy();
});

test("TC-PROP-008 the current tenancy's agreement (download at once) and condition photos, on the unit page", async () => {
  const photo = (id: string) => ({
    id,
    fileId: `f-${id}`,
    caption: null,
    width: 1,
    height: 1,
    createdAt: "2027-01-10T00:00:00Z",
  });
  fakeApi(
    routes([tenancy("t1", "active", "2027-01-15", "2028-01-14")], {
      "GET /tenancies/t1": () => ({ status: 404 }),
      "GET /tenancies/t1/agreements": () => ({
        status: 200,
        json: {
          agreements: [
            {
              id: "a2",
              version: 2,
              fileId: "f-a2",
              source: "scan",
              pageCount: 3,
              sizeBytes: 1,
              uploadedBy: "Wong",
              createdAt: "2027-01-12T00:00:00Z",
            },
            {
              id: "a1",
              version: 1,
              fileId: "f-a1",
              source: "upload",
              pageCount: null,
              sizeBytes: 1,
              uploadedBy: "Wong",
              createdAt: "2027-01-10T00:00:00Z",
            },
          ],
        },
      }),
      "GET /tenancies/t1/photo-sets": () => ({
        status: 200,
        json: { moveIn: [photo("i1"), photo("i2"), photo("i3")], moveOut: [], max: 60 },
      }),
    }),
  );
  renderAt(`/units/${UNIT}`);
  const now = await card();
  // The newest version, marked as a scan, one tap to download (through the API: checked and audited).
  const download = await within(now).findByRole("link", { name: "Download version 2" });
  expect(download.getAttribute("href")).toBe("/api/v1/files/f-a2");
  expect(download.hasAttribute("download")).toBe(true);
  expect(within(now).getByText(/Version 2 · Scanned/)).toBeTruthy();
  expect(await within(now).findByText("Move-in 3 · Move-out none")).toBeTruthy();
});

test("TC-PROP-008.2 a tenancy without an agreement or photos says so; nothing is asked of the user", async () => {
  fakeApi(
    routes([tenancy("t1", "active", "2027-01-15", "2028-01-14")], {
      "GET /tenancies/t1": () => ({ status: 404 }),
      "GET /tenancies/t1/agreements": () => ({ status: 200, json: { agreements: [] } }),
      "GET /tenancies/t1/photo-sets": () => ({ status: 200, json: { moveIn: [], moveOut: [], max: 60 } }),
    }),
  );
  renderAt(`/units/${UNIT}`);
  const now = await card();
  expect(await within(now).findByText("None yet")).toBeTruthy();
  expect(await within(now).findByText("Move-in none · Move-out none")).toBeTruthy();
  expect(within(now).queryByRole("link", { name: /Download/ })).toBeNull();
});
