import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";
import { windowOfMonths } from "./TenancyPage.tsx";

// CR-009 layout (Figma "UnitKeeper layout plan", boards 1–5), in the web app: the Renters tab, the Units filter
// sheet and chips, units grouped by property with who lives there and when rent is due, the desktop table, and
// the rent schedule's window. The data rules are the server's (tested there).

beforeEach(async () => {
  await i18n.changeLanguage("en");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const PROP = "01a00000-0000-7000-8000-0000000000f1";
const PROP2 = "01a00000-0000-7000-8000-0000000000f3";
const meAs = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "w@example.com", displayName: "Wong", role, language: "en" },
    csrfToken: "csrf",
  },
});
const aman = {
  id: PROP,
  name: "Residensi Aman",
  address: "Jalan 1",
  postcode: null,
  city: null,
  state: null,
};
const melati = {
  id: PROP2,
  name: "Taman Melati",
  address: "Jalan 2",
  postcode: null,
  city: null,
  state: null,
};
const base = {
  floor: null,
  type: null,
  bedrooms: 3,
  bathrooms: null,
  builtUpSqft: null,
  furnishing: null,
  notes: null,
  statusChangedAt: "2027-03-01T00:00:00Z",
};
const lived = {
  ...base,
  id: "u-1",
  propertyId: PROP,
  propertyName: "Residensi Aman",
  unitNumber: "A-03-2",
  askingRentSen: 180000,
  status: "occupied",
  occupant: { tenancyId: "t-1", renterName: "Ali bin Abu", moveOutDate: null },
  nextDue: { dueDate: "2099-04-15", amountSen: 180000 },
};
const leaving = {
  ...lived,
  id: "u-2",
  unitNumber: "C-08-1",
  status: "notice_given",
  occupant: { tenancyId: "t-2", renterName: "Kumar a/l Raju", moveOutDate: "2099-04-30" },
};
const empty = {
  ...base,
  id: "u-3",
  propertyId: PROP2,
  propertyName: "Taman Melati",
  unitNumber: "12A",
  askingRentSen: 120000,
  status: "vacant",
  occupant: null,
  nextDue: null,
};

/** Pretend the screen is desktop-wide (jsdom has no matchMedia). */
const desktop = () =>
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: query === "(min-width: 900px)",
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  );

test("TC-LAY-004 phone: an Admin has a Renters tab; an Agent doesn't", async () => {
  fakeApi({ "GET /me": meAs("admin") });
  const { unmount } = renderAt("/");
  const tabs = (await screen.findAllByRole("navigation", { name: "Main" })).at(-1) as HTMLElement;
  expect(
    within(tabs)
      .getAllByRole("link")
      .map((a) => a.textContent),
  ).toEqual(["Home", "Units", "Renters", "Viewings", "More"]);
  unmount();

  fakeApi({ "GET /me": meAs("agent") });
  renderAt("/");
  const agentTabs = (await screen.findAllByRole("navigation", { name: "Main" })).at(-1) as HTMLElement;
  expect(
    within(agentTabs)
      .getAllByRole("link")
      .map((a) => a.textContent),
  ).toEqual(["Home", "Units", "Viewings", "More"]);
});

test("TC-LAY-005 phone: units grouped by property; who lives there and when rent is due, or since when it's empty", async () => {
  fakeApi({
    "GET /me": meAs("admin"),
    "GET /properties": () => ({ status: 200, json: { properties: [aman, melati] } }),
    "GET /units": () => ({ status: 200, json: { units: [lived, leaving, empty] } }),
  });
  renderAt("/units");
  const aman_ = await screen.findByRole("region", { name: "Residensi Aman" });
  expect(within(aman_).getByText("2 units")).toBeTruthy();
  const a032 = within(aman_).getByRole("link", { name: /A-03-2/ });
  expect(within(a032).getByText("Ali bin Abu")).toBeTruthy();
  expect(within(a032).getByText("RM 1,800.00 due 15/04/2099")).toBeTruthy();
  expect(
    within(within(aman_).getByRole("link", { name: /C-08-1/ })).getByText("Moving out 30/04/2099"),
  ).toBeTruthy();

  const melati_ = screen.getByRole("region", { name: "Taman Melati" });
  const row = within(melati_).getByRole("link", { name: /12A/ });
  expect(within(row).getByText("Since 01/03/2027")).toBeTruthy();
  expect(within(row).getByText("Asking RM 1,200.00")).toBeTruthy();
  // Items are separate, so a wrapped line never ends in "·".
  expect(row.querySelector(".meta")?.textContent).not.toContain("·");
});

test("TC-LAY-006 phone: Filter opens a sheet; a choice shows as a chip that removes it again", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /properties": () => ({ status: 200, json: { properties: [aman, melati] } }),
    "GET /units": () => ({ status: 200, json: { units: [lived, leaving, empty] } }),
    "GET /units?status=vacant": () => ({ status: 200, json: { units: [empty] } }),
  });
  renderAt("/units");
  await screen.findByRole("region", { name: "Residensi Aman" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const sheet = screen.getByRole("dialog", { name: "Filter units" });
  // The sheet takes focus, and the page behind it can't be reached until it closes.
  expect(document.activeElement).toBe(within(sheet).getByLabelText("Property"));
  const list = document.querySelector(".unit-list") as HTMLElement;
  expect(list.inert).toBe(true);
  fireEvent.change(within(sheet).getByLabelText("Status"), { target: { value: "vacant" } });
  fireEvent.click(await within(sheet).findByRole("button", { name: "Show 1 unit" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect((document.querySelector(".unit-list") as HTMLElement).inert).toBe(false);

  // The active filter: a chip, and a count on the Filter button.
  expect(screen.getByRole("button", { name: /^Filter/ }).textContent).toBe("Filter1");
  fireEvent.click(screen.getByRole("button", { name: "Remove filter: Vacant" }));
  expect(await screen.findByRole("region", { name: "Residensi Aman" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Remove filter/ })).toBeNull();
  expect(calls.filter((c) => c.route === "GET /units").length).toBeGreaterThanOrEqual(2);

  // Escape closes the sheet too.
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("TC-LAY-007 desktop: an Admin gets a table with renter, rent and next due, grouped by property", async () => {
  desktop();
  fakeApi({
    "GET /me": meAs("admin"),
    "GET /properties": () => ({ status: 200, json: { properties: [aman, melati] } }),
    "GET /units": () => ({ status: 200, json: { units: [lived, leaving, empty] } }),
    // The unit page a row opens.
    "GET /units/u-1": () => ({ status: 200, json: { unit: { ...lived, statusOptions: [] } } }),
    "GET /tenancies?unitId=u-1": () => ({ status: 200, json: { tenancies: [] } }),
    "GET /units/u-1/status-history": () => ({ status: 200, json: { history: [] } }),
  });
  renderAt("/units");
  const table = await screen.findByRole("table");
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((h) => h.textContent),
  ).toEqual([
    "Unit",
    "Status",
    "Renter",
    "Rent",
    "Next due",
    // (the chevron column's header is hidden from screen readers)
    "Residensi Aman · 2 units",
    "Taman Melati · 1 unit",
  ]);
  const row = within(table).getByRole("link", { name: "A-03-2" }).closest("tr") as HTMLElement;
  expect(within(row).getByText("Ali bin Abu")).toBeTruthy();
  expect(within(row).getByText("RM 1,800.00")).toBeTruthy();
  expect(within(row).getByText("15/04/2099")).toBeTruthy();
  // No Filter button: the filters are in a row above the table.
  expect(screen.queryByRole("button", { name: "Filter" })).toBeNull();
  // A click anywhere on the row opens the unit.
  fireEvent.click(within(row).getByText("Ali bin Abu"));
  expect(await screen.findByRole("heading", { name: "A-03-2" })).toBeTruthy();
});

test("TC-LAY-008 desktop: an Agent's table has rooms and asking rent, never a renter or rent due", async () => {
  desktop();
  // What the API sends an Agent: no occupant or nextDue keys at all.
  const agentRow = Object.fromEntries(
    Object.entries(empty).filter(([key]) => key !== "occupant" && key !== "nextDue"),
  );
  fakeApi({
    "GET /me": meAs("agent"),
    "GET /properties": () => ({ status: 200, json: { properties: [melati] } }),
    "GET /units": () => ({ status: 200, json: { units: [agentRow] } }),
  });
  renderAt("/units");
  const table = await screen.findByRole("table");
  const headers = within(table)
    .getAllByRole("columnheader")
    .map((h) => h.textContent);
  expect(headers.slice(0, 4)).toEqual(["Unit", "Status", "Details", "Asking rent (RM)"]);
  expect(headers).not.toContain("Renter");
  expect(within(table).getByText("3 bed")).toBeTruthy();
});

test("TC-LAY-009 the rent schedule shows three months from the next one due, or the last three", () => {
  const months = Array.from({ length: 12 }, (_, i) => ({
    id: `p${i + 1}`,
    periodNo: i + 1,
    dueDate: `2027-${String(i + 1).padStart(2, "0")}-15`,
    amountSen: 180000,
    isMigrated: false,
    cancelledAt: null,
  }));
  const nos = (today: string) => windowOfMonths(months, today).map((p) => p.periodNo);
  expect(nos("2027-01-01")).toEqual([1, 2, 3]);
  expect(nos("2027-04-15")).toEqual([4, 5, 6]); // due today counts as next
  expect(nos("2027-04-16")).toEqual([5, 6, 7]);
  expect(nos("2027-11-20")).toEqual([12]);
  expect(nos("2028-03-01")).toEqual([10, 11, 12]); // all past: the last ones
  expect(windowOfMonths(months.slice(0, 2), "2028-03-01").map((p) => p.periodNo)).toEqual([1, 2]);
  // Moved out in September: October to December are cancelled, so the window shows the last months due.
  const movedOut = months.map((p) => (p.periodNo >= 10 ? { ...p, cancelledAt: "2027-09-30T00:00:00Z" } : p));
  expect(windowOfMonths(movedOut, "2027-11-20").map((p) => p.periodNo)).toEqual([7, 8, 9]);
});
