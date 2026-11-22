import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-07 Assign agents (FR-PROP-006/007), in the web app.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const PROP = "01a00000-0000-7000-8000-0000000000f1";
const UNIT = "01a00000-0000-7000-8000-0000000000f2";
const TAN = "01a00000-0000-7000-8000-0000000000b1";
const LIM = "01a00000-0000-7000-8000-0000000000b2";
const admin = () => ({
  status: 200,
  json: {
    user: {
      id: "01a00000-0000-7000-8000-00000000000a",
      email: "w@example.com",
      displayName: "Wong",
      role: "admin",
      language: "en",
    },
    csrfToken: "csrf",
  },
});
const person = (id: string, displayName: string, over: object = {}) => ({
  id,
  email: `${displayName.toLowerCase()}@example.com`,
  displayName,
  role: "agent",
  status: "active",
  language: "en",
  totpEnrolled: true,
  lockedUntil: null,
  createdAt: "2027-03-01T00:00:00Z",
  lastSeenAt: null,
  activeSessions: 0,
  ...over,
});
const users = () => ({
  status: 200,
  json: {
    users: [
      person(TAN, "Tan"),
      person(LIM, "Lim", { status: "invited", totpEnrolled: false }),
      person("01a00000-0000-7000-8000-0000000000b3", "Gone", { status: "deactivated" }),
      person("01a00000-0000-7000-8000-00000000000a", "Wong", { role: "admin" }),
    ],
  },
});
const unit = (agents: { id: string; displayName: string }[]) => ({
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
  askingRentSen: null,
  notes: null,
  status: "vacant",
  statusChangedAt: "2027-03-01T00:00:00Z",
  agents,
});

test("TC-PROP-006.3 on a unit page an Admin assigns an Agent and removes one; only active or invited Agents are offered", async () => {
  let agents: { id: string; displayName: string }[] = [];
  const calls = fakeApi({
    "GET /me": admin,
    "GET /users": users,
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit: unit(agents) } }),
    [`PUT /units/${UNIT}/assignments/${TAN}`]: () => {
      agents = [{ id: TAN, displayName: "Tan" }];
      return { status: 200, json: { unit: unit(agents) } };
    },
    [`DELETE /units/${UNIT}/assignments/${TAN}`]: () => {
      agents = [];
      return { status: 200, json: { unit: unit(agents) } };
    },
  });
  renderAt(`/units/${UNIT}`);
  expect(await screen.findByText(/No agent is assigned/)).toBeTruthy();

  // Deactivated people and Admins aren't offered; someone still invited is, marked as such.
  const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
  expect(options).toEqual(["Choose an agent", "Tan", "Lim (Invited)"]);

  fireEvent.change(screen.getByLabelText("Assign an agent"), { target: { value: TAN } });
  fireEvent.click(screen.getByRole("button", { name: "Assign" }));
  const remove = await screen.findByRole("button", { name: "Remove Tan" });
  expect(calls.some((c) => c.route === `PUT /units/${UNIT}/assignments/${TAN}`)).toBe(true);

  fireEvent.click(remove);
  expect(await screen.findByText(/No agent is assigned/)).toBeTruthy();
  expect(calls.some((c) => c.route === `DELETE /units/${UNIT}/assignments/${TAN}`)).toBe(true);
});

test("TC-PROP-007.1 the units list shows each unit's Agents and filters 'Needs assignment'", async () => {
  const calls = fakeApi({
    "GET /me": admin,
    "GET /users": users,
    "GET /properties": () => ({
      status: 200,
      json: {
        properties: [
          {
            id: PROP,
            name: "Residensi Aman",
            address: "x",
            postcode: null,
            city: null,
            state: null,
            unitCount: 1,
          },
        ],
      },
    }),
    "GET /units": () => ({ status: 200, json: { units: [unit([{ id: TAN, displayName: "Tan" }])] } }),
    "GET /units?needsAssignment=true": () => ({ status: 200, json: { units: [] } }),
  });
  renderAt("/units");
  expect(await screen.findByText(/Residensi Aman · Tan/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Agent"), { target: { value: "none" } });
  expect(await screen.findByText("No units match these filters.")).toBeTruthy();
  expect(calls.some((c) => c.route === "GET /units?needsAssignment=true")).toBe(true);
});

test("TC-PROP-006.4 'Assign all' explains that later units aren't included, then reports what it did", async () => {
  const calls = fakeApi({
    "GET /me": admin,
    "GET /users": users,
    "GET /properties": () => ({
      status: 200,
      json: {
        properties: [
          {
            id: PROP,
            name: "Residensi Aman",
            address: "x",
            postcode: null,
            city: null,
            state: null,
            unitCount: 10,
          },
        ],
      },
    }),
    [`POST /properties/${PROP}/assign-all`]: () => ({ status: 200, json: { unitsAssigned: 10 } }),
  });
  renderAt(`/properties/${PROP}/assign`);
  expect(
    await screen.findByText(/every unit this property has now \(10\)\. Units added later are not included/),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Assign all units" }));
  expect(screen.getAllByText("Choose an agent").length).toBeGreaterThan(1);
  fireEvent.change(screen.getByLabelText(/^Agent/), { target: { value: TAN } });
  fireEvent.click(screen.getByRole("button", { name: "Assign all units" }));

  expect(await screen.findByText("Tan is assigned to Residensi Aman: 10 units added.")).toBeTruthy();
  expect(calls.find((c) => c.route === `POST /properties/${PROP}/assign-all`)?.body).toEqual({
    agentId: TAN,
  });
});
