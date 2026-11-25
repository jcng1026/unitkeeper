import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-12 Create a tenancy (FR-TEN-001 to -004, FR-RENT-001/002), in the web app. Dates, overlap and status are
// the server's (tested there); these tests check the screens. Start dates are far in the future so "today"
// never matters.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const UNIT = "01a00000-0000-7000-8000-0000000000c1";
const ALI = "01a00000-0000-7000-8000-0000000000a1";
const TEN = "01a00000-0000-7000-8000-0000000000d1";
const me = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "wong@example.com", displayName: "Wong", role, language: "en" },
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
  askingRentSen: 180000,
  status: "vacant",
  statusChangedAt: "2027-03-01T00:00:00Z",
  statusOptions: [],
};
const ali = {
  id: ALI,
  fullName: "Ali bin Abu",
  idType: "nric",
  idMasked: "******-**-5678",
  phone: "012-3456789",
};
const summary = {
  id: TEN,
  unitId: UNIT,
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  renterId: ALI,
  renterName: "Ali bin Abu",
  renterIdMasked: "******-**-5678",
  startDate: "2099-01-31",
  endDate: "2100-01-30",
  durationMonths: 12,
  monthlyRentSen: 180000,
  moveOutDate: null,
  status: "upcoming",
};
const tenancy = {
  ...summary,
  occupantsNote: null,
  notes: null,
  paidUpTo: null,
  renewedFromId: null,
  renewedById: null,
  amendments: [],
  deposits: [],
  createdAt: "2027-03-01T00:00:00Z",
  periods: [
    { id: "p1", periodNo: 1, dueDate: "2099-01-31", amountSen: 180000, cancelledAt: null },
    { id: "p2", periodNo: 2, dueDate: "2099-02-28", amountSen: 180000, cancelledAt: null },
  ],
};

test("TC-TEN-001.8 an Admin's unit page lists its tenancies and offers 'New tenancy'", async () => {
  fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
    [`GET /tenancies?unitId=${UNIT}`]: () => ({ status: 200, json: { tenancies: [summary] } }),
    [`GET /units/${UNIT}/status-history`]: () => ({ status: 200, json: { history: [] } }),
  });
  renderAt(`/units/${UNIT}`);
  const section = (await screen.findByRole("heading", { name: "Tenancies" })).closest(
    "section",
  ) as HTMLElement;
  expect(within(section).getByRole("link", { name: "New tenancy" }).getAttribute("href")).toBe(
    `/units/${UNIT}/tenancies/new`,
  );
  const row = await within(section).findByRole("link", { name: /Ali bin Abu/ });
  expect(row.getAttribute("href")).toBe(`/tenancies/${TEN}`);
  // CR-009: dates and rent are separate items, so they wrap instead of being cut off.
  expect(within(row).getByText("31/01/2099 – 30/01/2100")).toBeTruthy();
  expect(within(row).getByText("RM 1,800.00")).toBeTruthy();
  expect(within(row).getByText("Upcoming")).toBeTruthy();
});

test("TC-TEN-002.2 new tenancy: pick the renter, see the end date and first due dates, save", async () => {
  const calls = fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
    "GET /renters": () => ({ status: 200, json: { renters: [ali] } }),
    "GET /renters?q=ali": () => ({ status: 200, json: { renters: [ali] } }),
    "POST /tenancies": () => ({ status: 201, json: { tenancy } }),
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
  });
  renderAt(`/units/${UNIT}/tenancies/new`);
  fireEvent.change(await screen.findByPlaceholderText("Name, phone or last 4 of the ID"), {
    target: { value: "ali" },
  });
  fireEvent.click(await screen.findByRole("button", { name: /Ali bin Abu/ }));
  expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Start (move-in) date"), { target: { value: "2099-01-31" } });
  // The asking rent is filled in; the preview follows the month-end rule (FR-RENT-002).
  expect((screen.getByLabelText("Monthly rent (RM)") as HTMLInputElement).value).toBe("1800.00");
  expect(screen.getByText("Ends 30/01/2100")).toBeTruthy();
  expect(screen.getByText(/First rent due 31\/01\/2099, 28\/02\/2099, 31\/03\/2099/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Save tenancy" }));
  expect(await screen.findByRole("heading", { name: "Rent schedule" })).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /tenancies")?.body).toEqual({
    unitId: UNIT,
    renterId: ALI,
    startDate: "2099-01-31",
    durationMonths: 12,
    monthlyRentSen: 180000,
    occupantsNote: null,
    notes: null,
  });
  expect(screen.getByText("28/02/2099")).toBeTruthy();
});

test("TC-TEN-003.4 no renter chosen: the form says so and sends nothing; an overlap is explained", async () => {
  const calls = fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
    "GET /renters": () => ({ status: 200, json: { renters: [ali] } }),
    "GET /renters?q=ali": () => ({ status: 200, json: { renters: [ali] } }),
    "POST /tenancies": () => ({ status: 409, json: { error: { code: "TENANCY_OVERLAP" } } }),
  });
  renderAt(`/units/${UNIT}/tenancies/new`);
  fireEvent.change(await screen.findByLabelText("Start (move-in) date"), { target: { value: "2099-01-31" } });
  fireEvent.click(screen.getByRole("button", { name: "Save tenancy" }));
  expect(await screen.findByText("Choose the renter")).toBeTruthy();
  expect(calls.some((c) => c.route === "POST /tenancies")).toBe(false);

  fireEvent.change(screen.getByPlaceholderText("Name, phone or last 4 of the ID"), {
    target: { value: "ali" },
  });
  fireEvent.click(await screen.findByRole("button", { name: /Ali bin Abu/ }));
  expect(screen.queryByText("Choose the renter")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save tenancy" }));
  expect(await screen.findByText("This unit already has a tenancy for some of these dates.")).toBeTruthy();
});

test("TC-TEN-001.4 CR-007 a renter not saved yet is added in a pop-up, picked, and the tenancy form keeps its values", async () => {
  const siti = {
    id: "01a00000-0000-7000-8000-0000000000a9",
    fullName: "Siti Aminah",
    idType: null,
    idMasked: null,
    phone: "013-9998888",
  };
  const calls = fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
    "GET /renters": () => ({ status: 200, json: { renters: [ali] } }),
    "GET /renters?q=Siti%20Aminah": () => ({ status: 200, json: { renters: [] } }),
    "POST /renters": () => ({ status: 201, json: { renter: siti } }),
  });
  renderAt(`/units/${UNIT}/tenancies/new`);
  fireEvent.change(await screen.findByLabelText("Start (move-in) date"), { target: { value: "2099-01-31" } });
  fireEvent.change(screen.getByPlaceholderText("Name, phone or last 4 of the ID"), {
    target: { value: "Siti Aminah" },
  });
  expect(await screen.findByText("No renter matches “Siti Aminah”.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add as new renter" }));

  const dialog = screen.getByRole("dialog", { name: "Add renter" });
  // What was searched for starts the name; the ID can wait.
  expect((within(dialog).getByLabelText("Full name") as HTMLInputElement).value).toBe("Siti Aminah");
  fireEvent.change(within(dialog).getByLabelText("Phone"), { target: { value: "013-9998888" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

  // Picked for the tenancy, the pop-up gone, and the date typed before still there.
  expect(await screen.findByRole("button", { name: "Change" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Siti Aminah")).toBeTruthy();
  expect(screen.getByText("013-9998888").textContent).toBe("013-9998888"); // no " · " with no ID
  expect((screen.getByLabelText("Start (move-in) date") as HTMLInputElement).value).toBe("2099-01-31");
  expect(calls.find((c) => c.route === "POST /renters")?.body).toMatchObject({
    fullName: "Siti Aminah",
    phone: "013-9998888",
    idNumber: "",
  });
  expect(calls.some((c) => c.route === "POST /tenancies")).toBe(false);
});

test("TC-TEN-001.5 CR-007 the pop-up closes with Cancel, or Escape before anything is typed; the form stays as it was", async () => {
  fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
    "GET /renters": () => ({ status: 200, json: { renters: [ali] } }),
  });
  renderAt(`/units/${UNIT}/tenancies/new`);
  fireEvent.click(await screen.findByRole("button", { name: "Not listed? Add a new renter" }));
  expect(screen.getByRole("dialog", { name: "Add renter" })).toBeTruthy();
  // The form behind can't be reached while the pop-up is open.
  expect(
    screen.getByRole("button", { name: "Save tenancy", hidden: true }).closest("form")?.hasAttribute("inert"),
  ).toBe(true);
  // Something typed: Escape doesn't throw it away; Cancel does.
  fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Phone"), { target: { value: "013" } });
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "Save tenancy" }).closest("form")?.hasAttribute("inert")).toBe(
    false,
  );
  // Nothing typed: Escape closes it.
  fireEvent.click(screen.getByRole("button", { name: "Not listed? Add a new renter" }));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("heading", { name: "New tenancy" })).toBeTruthy();
});

test("TC-TEN-001.6 CR-007 in the pop-up, a duplicate warning offers 'Use this renter', which picks the one recorded", async () => {
  const calls = fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
    "GET /renters": () => ({ status: 200, json: { renters: [ali] } }),
    "POST /renters": () => ({
      status: 409,
      json: {
        error: {
          code: "POSSIBLE_DUPLICATE",
          details: { matches: [{ ...ali, matchedOn: ["phone"] }] },
        },
      },
    }),
  });
  renderAt(`/units/${UNIT}/tenancies/new`);
  fireEvent.click(await screen.findByRole("button", { name: "Not listed? Add a new renter" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Full name"), { target: { value: "Ali Abu" } });
  fireEvent.change(within(dialog).getByLabelText("Phone"), { target: { value: "012-3456789" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  // No link away from the half-filled tenancy form: the recorded renter can be picked instead.
  expect(await within(dialog).findByText(/Use that renter instead, or save this one anyway/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Use this renter" }));
  expect(within(dialog).queryByRole("link", { name: "Ali bin Abu" })).toBeNull();

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
  expect(screen.getByText("Ali bin Abu")).toBeTruthy();
  expect(calls.filter((c) => c.route === "POST /renters")).toHaveLength(1);
});

test("TC-RNT-005.2 a renter's page lists their tenancies by unit (FR-RNT-005)", async () => {
  fakeApi({
    "GET /me": me("admin"),
    [`GET /renters/${ALI}`]: () => ({
      status: 200,
      json: {
        renter: {
          ...ali,
          email: null,
          nationality: null,
          emergencyName: null,
          emergencyPhone: null,
          employer: null,
          notes: null,
          createdAt: "2027-03-01T00:00:00Z",
          updatedAt: "2027-03-01T00:00:00Z",
        },
      },
    }),
    [`GET /tenancies?renterId=${ALI}`]: () => ({ status: 200, json: { tenancies: [summary] } }),
  });
  renderAt(`/renters/${ALI}`);
  const row = await screen.findByRole("link", { name: /B-12-3 · Residensi Aman/ });
  expect(row.getAttribute("href")).toBe(`/tenancies/${TEN}`);
});

test("TC-ACL-006.10 CR-006 an Agent sees no tenancies on the unit page and can't open the form", async () => {
  const calls = fakeApi({
    "GET /me": me("agent"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
  });
  renderAt(`/units/${UNIT}`);
  expect(await screen.findByRole("heading", { name: "B-12-3" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Tenancies" })).toBeNull();
  expect(calls.some((c) => c.route.startsWith("GET /tenancies"))).toBe(false);
});

test("TC-ACL-006.11 CR-006 an Agent typing the new-tenancy address is sent Home", async () => {
  fakeApi({ "GET /me": me("agent") });
  renderAt(`/units/${UNIT}/tenancies/new`);
  expect(await screen.findByRole("heading", { name: /Hello, Wong/ })).toBeTruthy();
});

test("TC-TEN-005.8 US-13 a start before today asks how far rent was paid, and sends the month", async () => {
  const calls = fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
    "GET /renters": () => ({ status: 200, json: { renters: [ali] } }),
    "GET /renters?q=ali": () => ({ status: 200, json: { renters: [ali] } }),
    "POST /tenancies": () => ({ status: 201, json: { tenancy } }),
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
  });
  renderAt(`/units/${UNIT}/tenancies/new`);
  fireEvent.change(await screen.findByPlaceholderText("Name, phone or last 4 of the ID"), {
    target: { value: "ali" },
  });
  fireEvent.click(await screen.findByRole("button", { name: /Ali bin Abu/ }));
  // A future start doesn't ask.
  expect(screen.queryByLabelText(/^Rent paid up to/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Start (move-in) date"), { target: { value: "2020-01-15" } });

  const paid = screen.getByLabelText(/^Rent paid up to/) as HTMLSelectElement;
  const options = [...paid.querySelectorAll("option")].map((o) => o.textContent);
  expect(options.slice(0, 3)).toEqual(["Choose…", "Nothing paid yet", "January 2020"]);
  expect(options.at(-1)).toBe("December 2020");

  fireEvent.click(screen.getByRole("button", { name: "Save tenancy" }));
  expect(await screen.findByText(/Choose the last month already paid/)).toBeTruthy();
  expect(calls.some((c) => c.route === "POST /tenancies")).toBe(false);

  fireEvent.change(paid, { target: { value: "2020-06" } });
  expect(screen.getByText("6 months recorded as paid before UnitKeeper")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save tenancy" }));
  await screen.findByRole("heading", { name: "Rent schedule" });
  expect(calls.find((c) => c.route === "POST /tenancies")?.body).toMatchObject({
    startDate: "2020-01-15",
    paidUpTo: "2020-06",
  });
});
