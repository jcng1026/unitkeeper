import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-06 Set up properties and units, in the web app.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const PROP = "01a00000-0000-7000-8000-0000000000f1";
const UNIT = "01a00000-0000-7000-8000-0000000000f2";
const meAs = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: {
      id: "01a00000-0000-7000-8000-00000000000a",
      email: "w@example.com",
      displayName: "Wong",
      role,
      language: "en",
    },
    csrfToken: "csrf",
  },
});
const aman = {
  id: PROP,
  name: "Residensi Aman",
  address: "Jalan Bukit Bintang",
  postcode: "55100",
  city: null,
  state: null,
  unitCount: 1,
};
const unit = {
  id: UNIT,
  propertyId: PROP,
  propertyName: "Residensi Aman",
  unitNumber: "B-12-3",
  floor: "12",
  type: "condo",
  bedrooms: 3,
  bathrooms: 2,
  builtUpSqft: 1100,
  furnishing: "partly",
  askingRentSen: 180050,
  notes: null,
  status: "vacant",
  statusChangedAt: "2027-03-01T00:00:00Z",
  agents: [] as { id: string; displayName: string }[],
};
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test("a first-time Admin is led to add a property, then straight to its first unit", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /properties": () => ({ status: 200, json: { properties: [] } }),
    "GET /units": () => ({ status: 200, json: { units: [] } }),
    "POST /properties": () => ({ status: 201, json: { property: { ...aman, unitCount: 0 } } }),
  });
  renderAt("/units");
  expect(await screen.findByText("Add a property first, then add its units.")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "Add property" }));

  fireEvent.click(await screen.findByRole("button", { name: "Save" }));
  expect(screen.getByText("Enter the property name")).toBeTruthy();
  expect(screen.getByText("Enter the address")).toBeTruthy();

  type(/^Property name/, "Residensi Aman");
  type(/^Address/, "Jalan Bukit Bintang");
  type(/^Postcode/, "5510");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText("A postcode has 5 digits")).toBeTruthy();
  type(/^Postcode/, "55100");
  fireEvent.change(screen.getByLabelText("State"), { target: { value: "W.P. Kuala Lumpur" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("Residensi Aman added. Add its units next.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Add unit" })).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /properties")?.body).toEqual({
    name: "Residensi Aman",
    address: "Jalan Bukit Bintang",
    postcode: "55100",
    city: null,
    state: "W.P. Kuala Lumpur",
  });
});

test("adding a unit: typed amounts become sen, empty fields are left out, then its page shows it", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /properties": () => ({ status: 200, json: { properties: [aman] } }),
    "POST /units": () => ({ status: 201, json: { unit } }),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
  });
  renderAt(`/units/new?propertyId=${PROP}`);
  await screen.findByRole("heading", { name: "Add unit" });

  type(/^Asking rent/, "1,800.50");
  type(/^Bedrooms/, "three");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText("Enter a unit number")).toBeTruthy();
  expect(screen.getByText("Enter a whole number")).toBeTruthy();

  type(/^Unit number/, "B-12-3");
  type(/^Bedrooms/, "3");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByRole("heading", { name: "B-12-3" })).toBeTruthy();
  expect(screen.getByText("RM 1,800.50")).toBeTruthy();
  expect(screen.getByText("Vacant")).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /units")?.body).toEqual({
    propertyId: PROP,
    unitNumber: "B-12-3",
    floor: null,
    type: null,
    bedrooms: 3,
    bathrooms: null,
    builtUpSqft: null,
    furnishing: null,
    askingRentSen: 180050,
    notes: null,
  });
});

test("a unit number already used in that property is explained under the field", async () => {
  fakeApi({
    "GET /me": meAs("admin"),
    "GET /properties": () => ({ status: 200, json: { properties: [aman] } }),
    "POST /units": () => ({ status: 409, json: { error: { code: "UNIT_NUMBER_TAKEN" } } }),
  });
  renderAt(`/units/new?propertyId=${PROP}`);
  await screen.findByRole("heading", { name: "Add unit" });
  type(/^Unit number/, "b-12-3");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("This property already has a unit with this number.")).toBeTruthy();
});

test("the units list filters by status, and the choice is kept in the address", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /properties": () => ({ status: 200, json: { properties: [aman] } }),
    "GET /units": () => ({ status: 200, json: { units: [unit] } }),
    "GET /units?status=occupied": () => ({ status: 200, json: { units: [] } }),
  });
  renderAt("/units");
  expect(await screen.findByText("No agent")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Status"), { target: { value: "occupied" } });
  expect(await screen.findByText("No units match these filters.")).toBeTruthy();
  expect(calls.some((c) => c.route === "GET /units?status=occupied")).toBe(true);
});

test("Agents don't see Units yet (it arrives with their assigned units in US-08)", async () => {
  fakeApi({ "GET /me": meAs("agent") });
  renderAt("/");
  await screen.findByRole("heading", { name: "Hello, Wong" });
  expect(screen.queryByRole("link", { name: "Units" })).toBeNull();
});
