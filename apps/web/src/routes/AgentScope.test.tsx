import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-08 Agent sees only assigned units, and search (FR-SRCH-001), in the web app. What an Agent may *see* is the
// API's decision (tested there); these tests check the screens show only that, without Admin controls.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const PROP = "01a00000-0000-7000-8000-0000000000f1";
const MINE = "01a00000-0000-7000-8000-0000000000f2";
const TAN = "01a00000-0000-7000-8000-0000000000b1";
const meAs = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: { id: TAN, email: "tan@example.com", displayName: "Tan", role, language: "en" },
    csrfToken: "csrf",
  },
});
const unit = {
  id: MINE,
  propertyId: PROP,
  propertyName: "Residensi Aman",
  unitNumber: "B-12-3",
  floor: null,
  type: null,
  bedrooms: null,
  bathrooms: null,
  builtUpSqft: null,
  furnishing: null,
  askingRentSen: null,
  notes: null,
  status: "vacant",
  statusChangedAt: "2027-03-01T00:00:00Z",
  agents: [{ id: TAN, displayName: "Tan" }],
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

test("TC-ACL-002.2 an Agent has Units and Search, sees their units, and no Admin controls", async () => {
  const calls = fakeApi({
    "GET /me": meAs("agent"),
    "GET /properties": () => ({ status: 200, json: { properties: [aman] } }),
    "GET /units": () => ({ status: 200, json: { units: [unit] } }),
  });
  renderAt("/units");
  expect(await screen.findByText("B-12-3")).toBeTruthy();
  const nav = screen.getAllByRole("navigation", { name: "Main" })[0] as HTMLElement;
  expect(within(nav).getByRole("link", { name: "Units" })).toBeTruthy();
  expect(within(nav).getByRole("link", { name: "Search" })).toBeTruthy();

  expect(screen.queryByRole("link", { name: "Add unit" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Properties" })).toBeNull();
  expect(screen.queryByLabelText("Agent")).toBeNull();
  // The Admin-only users list is never asked for.
  expect(calls.some((c) => c.route === "GET /users")).toBe(false);
});

test("an Agent's unit page: they can edit details, see who is assigned, but can't assign", async () => {
  fakeApi({
    "GET /me": meAs("agent"),
    [`GET /units/${MINE}`]: () => ({ status: 200, json: { unit } }),
  });
  renderAt(`/units/${MINE}`);
  expect(await screen.findByRole("heading", { name: "B-12-3" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Edit unit" })).toBeTruthy();
  const agents = screen.getByRole("heading", { name: "Agents" }).closest("section") as HTMLElement;
  expect(within(agents).getByText("Tan")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  expect(screen.queryByLabelText("Assign an agent")).toBeNull();
});

test("TC-ACL-004.2 another unit's link shows 'not found', the same as a unit that doesn't exist", async () => {
  fakeApi({
    "GET /me": meAs("agent"),
    "GET /units/01a00000-0000-7000-8000-0000000000ff": () => ({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    }),
  });
  renderAt("/units/01a00000-0000-7000-8000-0000000000ff");
  expect(await screen.findByText("This unit does not exist or is no longer assigned to you.")).toBeTruthy();
});

test("an Agent with no units is told an Admin assigns them, not to add a property", async () => {
  fakeApi({
    "GET /me": meAs("agent"),
    "GET /properties": () => ({ status: 200, json: { properties: [] } }),
    "GET /units": () => ({ status: 200, json: { units: [] } }),
  });
  renderAt("/units");
  expect(await screen.findByText("No units are assigned to you yet. An Admin can assign them.")).toBeTruthy();
  expect(screen.queryByText("Add a property first, then add its units.")).toBeNull();
});

test("TC-ACL-005.2 removed while on the unit page: Edit shows 'not found', not the old details", async () => {
  let removed = false;
  fakeApi({
    "GET /me": meAs("agent"),
    [`GET /units/${MINE}`]: () =>
      removed ? { status: 404, json: { error: { code: "NOT_FOUND" } } } : { status: 200, json: { unit } },
    "GET /properties": () => ({ status: 200, json: { properties: [aman] } }),
  });
  renderAt(`/units/${MINE}`);
  const edit = await screen.findByRole("link", { name: "Edit unit" });
  removed = true; // the Admin removes the assignment now
  fireEvent.click(edit);
  expect(await screen.findByText("This unit does not exist or is no longer assigned to you.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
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
  expect(link.getAttribute("href")).toBe(`/units/${MINE}`);
  // Typing paused once, after "B-12": one request, not one per key press.
  expect(calls.filter((c) => c.route.startsWith("GET /search")).map((c) => c.route)).toEqual([
    "GET /search?q=B-12",
  ]);

  fireEvent.change(box, { target: { value: "C-05" } });
  expect(await screen.findByText("Nothing matches “C-05”.")).toBeTruthy();
});
