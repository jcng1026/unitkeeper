import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { businessDate } from "@unitkeeper/shared";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";
import { rangeOf } from "./Calendar.tsx";

// US-31 Calendar (FR-CAL-001 to -007) and US-32 prospects in search, in the web app. Who sees what is the
// server's (apps/api calendar.int.test.ts).

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const today = businessDate(new Date());
const me = (role: "admin" | "agent", id: string, name: string) => () => ({
  status: 200,
  json: { user: { id, email: "x@example.com", displayName: name, role, language: "en" }, csrfToken: "c" },
});
const shell = {
  "GET /notifications/unread-count": () => ({ status: 200, json: { count: 0 } }),
  "GET /properties": () => ({ status: 200, json: { properties: [{ id: "p1", name: "Residensi Aman" }] } }),
  "GET /viewings/people": () => ({
    status: 200,
    json: {
      people: [
        { id: "tan", name: "Tan", role: "agent" },
        { id: "wong", name: "Wong", role: "admin" },
      ],
    },
  }),
};
const at = (time: string) => new Date(`${today}T${time}:00+08:00`).toISOString();
const person = (id: string, name: string, role: "admin" | "agent") => ({ id, name, role });
const viewing = {
  id: "v1",
  unitId: "u2",
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  startsAt: at("14:00"),
  durationMin: 30,
  status: "scheduled",
  assigned: person("tan", "Tan", "agent"),
  attending: person("lim", "Lim", "agent"),
  decisionReason: null,
  decidedAt: null,
  notes: null,
  createdBy: "tan",
  replacesId: null,
  duplicatedFromId: null,
  unitUnavailable: false,
  needsReassignment: false,
  prospect: {
    name: "Mr Wong",
    phone: "012",
    preferredMoveIn: null,
    budgetSen: null,
    occupants: null,
    notes: null,
  },
};
const month = rangeOf("month", today);
const calKey = (r: { from: string; to: string }, extra = "") =>
  `GET /calendar?from=${r.from}&to=${r.to}${extra}`;

test("TC-CAL-001.2 US-31 an Admin's month: weeks start Monday; today's events each with its label, opening its record", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("admin", "wong", "Wong"),
    [calKey(month)]: () => ({
      status: 200,
      json: {
        rent: [
          {
            type: "rent_overdue",
            date: today,
            rentPeriodId: "r1",
            tenancyId: "t1",
            unitId: "u1",
            unitNumber: "A-03-2",
            propertyName: "Residensi Aman",
            amountSen: 180000,
            daysOverdue: 3,
          },
        ],
        renewals: [
          {
            type: "renewal",
            date: today,
            tenancyId: "t9",
            unitId: "u9",
            unitNumber: "C-08-1",
            propertyName: "Residensi Aman",
          },
        ],
        viewings: [viewing],
      },
    }),
  });
  renderAt("/calendar");
  const grid = await screen.findByRole("grid");
  expect(
    within(grid)
      .getAllByRole("columnheader")
      .map((h) => h.textContent),
  ).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  const overdue = await screen.findByRole("link", { name: /Rent overdue A-03-2, Residensi Aman/ });
  expect(overdue.getAttribute("href")).toBe("/tenancies/t1");
  expect(screen.getByRole("link", { name: /Tenancy ends C-08-1/ }).getAttribute("href")).toBe(
    "/tenancies/t9",
  );
  const v = screen.getByRole("link", { name: /Viewing 14:00–14:30 · B-12-3/ });
  expect(v.getAttribute("href")).toBe("/viewings/v1");
  // FR-CAL-005: assigned in red, attending in blue, each labelled.
  expect(within(v).getByText("Tan (Agent) — Assigned").className).toContain("assigned-text");
  expect(within(v).getByText("Lim (Agent) — Attending").className).toContain("attending-text");
});

test("TC-CAL-003.3 US-31 an Admin filters by Agent Tan and viewings only: the request says so", async () => {
  const calls = fakeApi({
    ...shell,
    "GET /me": me("admin", "wong", "Wong"),
    [calKey(month)]: () => ({ status: 200, json: { rent: [], renewals: [], viewings: [] } }),
    [calKey(month, "&agentId=tan")]: () => ({ status: 200, json: { rent: [], renewals: [], viewings: [] } }),
    [calKey(month, "&types=viewing&agentId=tan")]: () => ({
      status: 200,
      json: { rent: [], renewals: [], viewings: [viewing] },
    }),
  });
  renderAt("/calendar");
  const agent = await screen.findByLabelText("Agent");
  await waitFor(() => expect((agent as HTMLSelectElement).options.length).toBe(2)); // All agents, Tan
  fireEvent.change(agent, { target: { value: "tan" } });
  fireEvent.click(screen.getByLabelText("Rent"));
  fireEvent.click(screen.getByLabelText("Renewals"));
  await waitFor(() =>
    expect(calls.some((c) => c.route === calKey(month, "&types=viewing&agentId=tan"))).toBe(true),
  );
  expect(await screen.findByRole("link", { name: /B-12-3/ })).toBeTruthy();
});

test("TC-CAL-002.2 an Agent's calendar: their viewing, others' as slots without names; no filters", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("agent", "tan", "Tan"),
    [calKey(month)]: () => ({
      status: 200,
      json: {
        viewings: [viewing],
        slots: [
          {
            startsAt: at("16:00"),
            durationMin: 30,
            state: "pending",
            unitId: "u2",
            unitNumber: "B-12-3",
            propertyName: "Residensi Aman",
          },
        ],
      },
    }),
    "GET /notifications?unread=true": () => ({ status: 200, json: { notifications: [], more: false } }),
  });
  renderAt("/calendar");
  const slot = await screen.findByRole("link", { name: /Pending request 16:00–16:30 · B-12-3/ });
  expect(slot.getAttribute("href")).toBe("/units/u2");
  expect(screen.queryByLabelText("Agent")).toBeNull();
  expect(screen.queryByText(/Rent/)).toBeNull();
});

test("TC-CAL-007 US-31 the day view: tapping an empty 14:00 opens the booking form with that time", async () => {
  const day = rangeOf("day", today);
  fakeApi({
    ...shell,
    "GET /me": me("admin", "wong", "Wong"),
    [calKey(month)]: () => ({ status: 200, json: { rent: [], renewals: [], viewings: [] } }),
    [calKey(day)]: () => ({ status: 200, json: { rent: [], renewals: [], viewings: [] } }),
    "GET /units": () => ({ status: 200, json: { units: [] } }),
    "GET /users": () => ({ status: 200, json: { users: [] } }),
  });
  renderAt("/calendar");
  fireEvent.click(await screen.findByRole("button", { name: "Day" }));
  const free = await screen.findByRole("link", { name: "Book a viewing at 14:00" });
  expect(free.getAttribute("href")).toBe(`/viewings/new?date=${today}&time=14:00`);
  fireEvent.click(free);
  const start = (await screen.findByLabelText(/^Start time/)) as HTMLInputElement;
  expect(start.value).toBe("14:00");
  expect((screen.getByLabelText(/^Date/) as HTMLInputElement).value).toBe(today);
});

test("TC-SRCH-002.3 US-32 search shows prospects, each opening their viewing", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /search?q=%E9%99%88": () => ({
      status: 200,
      json: {
        units: [],
        renters: [],
        prospects: [
          {
            viewingId: "v1",
            name: "陈小明",
            phone: "012-777 4321",
            unitNumber: "B-12-3",
            propertyName: "Residensi Aman",
            startsAt: at("14:00"),
            status: "scheduled",
          },
        ],
      },
    }),
  });
  renderAt("/search?q=%E9%99%88");
  const section = (await screen.findByRole("heading", { name: "Prospects" })).closest("section")!;
  const row = within(section).getByRole("link", { name: /陈小明/ });
  expect(row.getAttribute("href")).toBe("/viewings/v1");
  expect(row.textContent).toContain("012-777 4321 · B-12-3, Residensi Aman");
});
