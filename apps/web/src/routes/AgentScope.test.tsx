import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-08 as changed by CR-006: an Agent sees available units, read-only, and search (FR-SRCH-001), in the web
// app. What an Agent may *see* is the API's decision (tested there); these tests check the screens show only
// that, without Admin controls.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const PROP = "01a00000-0000-7000-8000-0000000000f1";
const UNIT = "01a00000-0000-7000-8000-0000000000f2";
const TAN = "01a00000-0000-7000-8000-0000000000b1";
const meAs = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: { id: TAN, email: "tan@example.com", displayName: "Tan", role, language: "en" },
    csrfToken: "csrf",
  },
});
// What the API sends an Agent: no notes, no status options (CR-006).
const unit = {
  id: UNIT,
  propertyId: PROP,
  propertyName: "Residensi Aman",
  unitNumber: "B-12-3",
  floor: null,
  type: null,
  bedrooms: 3,
  bathrooms: null,
  builtUpSqft: null,
  furnishing: null,
  askingRentSen: 180000,
  status: "vacant",
  statusChangedAt: "2027-03-01T00:00:00Z",
  statusOptions: [],
};
const aman = {
  id: PROP,
  name: "Residensi Aman",
  address: "x",
  postcode: null,
  city: null,
  state: null,
  unitCount: 1,
};

test("TC-ACL-002.2 an Agent has Units and Search, sees available units with asking rent, and no Admin controls", async () => {
  fakeApi({
    "GET /me": meAs("agent"),
    "GET /properties": () => ({ status: 200, json: { properties: [aman] } }),
    "GET /units": () => ({ status: 200, json: { units: [unit] } }),
  });
  renderAt("/units");
  // CR-009: grouped by property; an Agent's row has the asking rent and rooms, never a renter or rent due.
  const group = await screen.findByRole("region", { name: "Residensi Aman" });
  for (const item of ["Since 01/03/2027", "Asking RM 1,800.00", "3 bed"]) {
    expect(within(group).getByText(item)).toBeTruthy();
  }
  const nav = screen.getAllByRole("navigation", { name: "Main" })[0] as HTMLElement;
  expect(within(nav).getByRole("link", { name: "Units" })).toBeTruthy();
  expect(within(nav).getByRole("link", { name: "Search" })).toBeTruthy();

  expect(screen.queryByRole("link", { name: "Add unit" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Properties" })).toBeNull();
  // Other statuses could never match for an Agent, so they aren't offered.
  const statuses = [...screen.getByLabelText("Status").querySelectorAll("option")].map((o) => o.textContent);
  expect(statuses).toEqual(["All statuses", "Vacant", "Notice given"]);
});

test("an Agent's unit page is read-only: no edit, no status change, no status history", async () => {
  const calls = fakeApi({
    "GET /me": meAs("agent"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
  });
  renderAt(`/units/${UNIT}`);
  expect(await screen.findByRole("heading", { name: "B-12-3" })).toBeTruthy();
  expect(screen.getByText("RM 1,800.00")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Edit unit" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Change status" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Status history" })).toBeNull();
  // The history (whose reasons can mention a renter) is never even asked for.
  expect(calls.some((c) => c.route.endsWith("/status-history"))).toBe(false);
});

test("an Agent typing a unit's edit address is sent Home", async () => {
  fakeApi({
    "GET /me": meAs("agent"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
  });
  renderAt(`/units/${UNIT}/edit`);
  expect(await screen.findByRole("heading", { name: /Hello, Tan/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("with nothing available, an Agent is told so, not to add a property", async () => {
  fakeApi({
    "GET /me": meAs("agent"),
    "GET /properties": () => ({ status: 200, json: { properties: [] } }),
    "GET /units": () => ({ status: 200, json: { units: [] } }),
  });
  renderAt("/units");
  expect(await screen.findByText("No units are available right now.")).toBeTruthy();
  expect(screen.queryByText("Add a property first, then add its units.")).toBeNull();
});

test("TC-ACL-004.2 an unavailable unit's link shows 'not found', the same as a unit that doesn't exist", async () => {
  fakeApi({
    "GET /me": meAs("agent"),
    "GET /units/01a00000-0000-7000-8000-0000000000ff": () => ({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    }),
  });
  renderAt("/units/01a00000-0000-7000-8000-0000000000ff");
  expect(await screen.findByText("This unit does not exist or is no longer available to you.")).toBeTruthy();
});

test("TC-SRCH-001.2 search asks once typing pauses, shows matching units, and says when nothing matches", async () => {
  const calls = fakeApi({
    "GET /me": meAs("agent"),
    "GET /search?q=B-12": () => ({ status: 200, json: { units: [unit] } }),
    "GET /search?q=C-05": () => ({ status: 200, json: { units: [] } }),
  });
  renderAt("/search");
  const box = await screen.findByPlaceholderText("Unit number or property");
  fireEvent.change(box, { target: { value: "B-1" } });
  fireEvent.change(box, { target: { value: "B-12" } });

  const link = await screen.findByRole("link", { name: /B-12-3/ });
  expect(link.getAttribute("href")).toBe(`/units/${UNIT}`);
  // Typing paused once, after "B-12": one request, not one per key press.
  expect(calls.filter((c) => c.route.startsWith("GET /search")).map((c) => c.route)).toEqual([
    "GET /search?q=B-12",
  ]);

  fireEvent.change(box, { target: { value: "C-05" } });
  expect(await screen.findByText("Nothing matches “C-05”.")).toBeTruthy();
});
