import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// CR-008 Soft delete, in the web app: a deliberate second click, the server's refusal explained, and away from the
// deleted record afterwards. The rules (what may be deleted, the unit's status) are the server's, tested there.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const TEN = "01a00000-0000-7000-8000-0000000000d1";
const UNIT = "01a00000-0000-7000-8000-0000000000c1";
const PROP = "01a00000-0000-7000-8000-0000000000b1";
const admin = () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "wong@example.com", displayName: "Wong", role: "admin", language: "en" },
    csrfToken: "csrf",
  },
});
const tenancy = {
  id: TEN,
  unitId: UNIT,
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  renterId: "r-1",
  renterName: "Ali bin Abu",
  renterIdMasked: null,
  startDate: "2099-01-15",
  endDate: "2100-01-14",
  durationMonths: 12,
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
  periods: [],
};
const unit = {
  id: UNIT,
  propertyId: PROP,
  propertyName: "Residensi Aman",
  unitNumber: "B-12-3",
  floor: null,
  type: null,
  bedrooms: null,
  bathrooms: null,
  builtUpSqft: null,
  furnishing: null,
  askingRentSen: 180000,
  status: "vacant",
  statusChangedAt: "2027-03-01T00:00:00Z",
  statusOptions: [],
};

test("TC-DEL-007 deleting a tenancy takes a second, deliberate click, then goes back to the unit", async () => {
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
    [`DELETE /tenancies/${TEN}`]: () => ({ status: 204 }),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
    [`GET /tenancies?unitId=${UNIT}`]: () => ({ status: 200, json: { tenancies: [] } }),
    [`GET /units/${UNIT}/status-history`]: () => ({ status: 200, json: { history: [] } }),
  });
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: /^Delete tenancy/ }));
  // The first click only explains; nothing is sent yet.
  expect(calls.some((c) => c.route.startsWith("DELETE"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Delete this tenancy" }));

  expect(await screen.findByRole("heading", { name: "B-12-3" })).toBeTruthy();
  expect(calls.filter((c) => c.route === `DELETE /tenancies/${TEN}`)).toHaveLength(1);
});

test("TC-DEL-008 a refusal says what to delete first, and the page stays", async () => {
  fakeApi({
    "GET /me": admin,
    "GET /properties": () => ({
      status: 200,
      json: {
        properties: [
          {
            id: PROP,
            name: "Residensi Aman",
            address: "Jalan 1",
            postcode: null,
            city: null,
            state: null,
            unitCount: 1,
          },
        ],
      },
    }),
    [`DELETE /properties/${PROP}`]: () => ({ status: 409, json: { error: { code: "PROPERTY_HAS_UNITS" } } }),
  });
  renderAt(`/properties/${PROP}/edit`);
  fireEvent.click(await screen.findByRole("button", { name: /^Delete property/ }));
  fireEvent.click(screen.getByRole("button", { name: "Delete Residensi Aman" }));
  expect(await screen.findByText("This property still has units. Delete them first.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Edit property" })).toBeTruthy();
});

test("TC-DEL-009 adding a record offers no delete; Cancel closes the question", async () => {
  fakeApi({ "GET /me": admin, "GET /properties": () => ({ status: 200, json: { properties: [] } }) });
  renderAt("/renters/new");
  await screen.findByLabelText("Full name");
  expect(screen.queryByRole("button", { name: /^Delete renter/ })).toBeNull();

  fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
  });
  renderAt(`/tenancies/${TEN}`);
  fireEvent.click(await screen.findByRole("button", { name: /^Delete tenancy/ }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("button", { name: "Delete this tenancy" })).toBeNull();
});
