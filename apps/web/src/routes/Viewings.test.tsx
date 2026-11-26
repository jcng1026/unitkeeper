import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";
import { notificationText } from "./Notifications.tsx";

// US-27/38/28 viewings in the web app: booking, the warnings, the three scenarios' labels, approving, Home's
// requests. Who may do what is the server's (apps/api viewings.int.test.ts).

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const me =
  (role: "admin" | "agent", id = "u1", name = role === "admin" ? "Wong" : "Tan") =>
  () => ({
    status: 200,
    json: { user: { id, email: "x@example.com", displayName: name, role, language: "en" }, csrfToken: "c" },
  });
const shell = { "GET /notifications/unread-count": () => ({ status: 200, json: { count: 0 } }) };
const unit = {
  id: "unit1",
  propertyId: "p1",
  propertyName: "Residensi Aman",
  unitNumber: "B-12-3",
  status: "vacant",
};
const person = (id: string, name: string, role: "admin" | "agent") => ({ id, name, role });
const viewing = (over: object = {}) => ({
  id: "v1",
  unitId: "unit1",
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  startsAt: "2099-03-20T06:00:00.000Z", // Sat 20 Mar, 14:00 in Malaysia
  durationMin: 30,
  status: "requested",
  assigned: person("u1", "Tan", "agent"),
  attending: person("u1", "Tan", "agent"),
  decisionReason: null,
  decidedAt: null,
  notes: null,
  createdBy: "u1",
  prospect: {
    name: "Mr Wong",
    phone: "012-888 1234",
    preferredMoveIn: null,
    budgetSen: null,
    occupants: null,
    notes: null,
  },
  ...over,
});

test("TC-VIEW-001.2 US-27 an Agent requests a viewing: the unit's taken times show, then the request is sent", async () => {
  const calls = fakeApi({
    ...shell,
    "GET /me": me("agent"),
    "GET /units": () => ({ status: 200, json: { units: [unit] } }),
    "GET /viewings/slots?unitId=unit1&date=2099-03-20": () => ({
      status: 200,
      json: {
        slots: [{ startsAt: "2099-03-20T06:00:00.000Z", durationMin: 30, state: "pending", mine: false }],
      },
    }),
    "POST /viewings": () => ({ status: 201, json: { viewing: viewing() } }),
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing() } }),
  });
  renderAt("/viewings/new?unitId=unit1");
  expect(await screen.findByRole("heading", { name: "Request a viewing" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: "2099-03-20" } });
  expect(await screen.findByText(/14:00–14:30/)).toBeTruthy();
  expect(screen.getByText(/Pending request/)).toBeTruthy();
  expect(screen.queryByLabelText(/Assigned/)).toBeNull(); // an Agent's booking is theirs

  fireEvent.change(screen.getByLabelText(/^Start time/), { target: { value: "15:00" } });
  fireEvent.change(screen.getByLabelText(/^Length/), { target: { value: "45" } });
  fireEvent.change(screen.getByLabelText(/^Prospect's name/), { target: { value: "Mr Wong" } });
  fireEvent.change(screen.getByLabelText(/^Phone/), { target: { value: "012-888 1234" } });
  fireEvent.click(screen.getByRole("button", { name: "Request a viewing" }));
  expect(await screen.findByText("Request sent. An Admin will approve or decline it.")).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /viewings")?.body).toMatchObject({
    unitId: "unit1",
    date: "2099-03-20",
    startTime: "15:00",
    durationMin: 45,
    prospect: { name: "Mr Wong", phone: "012-888 1234" },
  });
  expect(calls.find((c) => c.route === "POST /viewings")?.body).not.toHaveProperty("attendingUserId");
});

test("TC-VIEW-008.2 a warning is shown before saving; 'Request anyway' sends it again with confirm", async () => {
  let tries = 0;
  const calls = fakeApi({
    ...shell,
    "GET /me": me("agent"),
    "GET /units": () => ({ status: 200, json: { units: [unit] } }),
    "POST /viewings": () =>
      ++tries === 1
        ? {
            status: 422,
            json: {
              error: {
                code: "VIEWING_WARNINGS",
                details: {
                  warnings: [
                    { code: "ATTENDING_OVERLAP", startsAt: "2099-03-20T06:15:00.000Z", durationMin: 30 },
                  ],
                },
              },
            },
          }
        : { status: 201, json: { viewing: viewing() } },
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing() } }),
  });
  renderAt("/viewings/new?unitId=unit1");
  fireEvent.change(await screen.findByLabelText(/^Start time/), { target: { value: "14:00" } });
  fireEvent.change(screen.getByLabelText(/^Prospect's name/), { target: { value: "Mr Wong" } });
  fireEvent.change(screen.getByLabelText(/^Phone/), { target: { value: "012-888 1234" } });
  fireEvent.click(screen.getByRole("button", { name: "Request a viewing" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("The person attending already has a viewing");
  expect(alert.textContent).toContain("14:15–14:45");
  fireEvent.click(within(alert).getByRole("button", { name: "Request anyway" }));
  await waitFor(() => expect(tries).toBe(2));
  expect(calls.filter((c) => c.route === "POST /viewings")[1]?.body).toMatchObject({ confirm: true });
});

test("TC-VIEW-003.2 US-28 labels: one person 'Assigned & attending'; two people, 'Assigned' and 'Attending'", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("admin", "a1"),
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing({ status: "scheduled" }) } }),
    "GET /viewings/v2": () => ({
      status: 200,
      json: {
        viewing: viewing({
          id: "v2",
          status: "scheduled",
          assigned: person("u1", "Tan", "agent"),
          attending: person("u2", "Lim", "agent"),
        }),
      },
    }),
  });
  const first = renderAt("/viewings/v1");
  expect(await screen.findByText("Tan (Agent) — Assigned & attending")).toBeTruthy();
  first.unmount();
  renderAt("/viewings/v2");
  const assigned = await screen.findByText("Tan (Agent) — Assigned");
  const attending = screen.getByText("Lim (Agent) — Attending");
  expect(assigned.className).toContain("assigned-text");
  expect(attending.className).toContain("attending-text");
});

test("TC-VIEW-012.4 an Admin approves a request from its page; the Agent sees it waiting and can withdraw it", async () => {
  let status = "requested";
  const calls = fakeApi({
    ...shell,
    "GET /me": me("admin", "a1"),
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing({ status }) } }),
    "POST /viewings/v1/approve": () => {
      status = "scheduled";
      return { status: 200, json: { viewing: viewing({ status }), declined: 0 } };
    },
  });
  const admin = renderAt("/viewings/v1");
  fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
  await waitFor(() => expect(calls.some((c) => c.route === "POST /viewings/v1/approve")).toBe(true));
  expect(await screen.findByText("Approved")).toBeTruthy();
  admin.unmount();

  fakeApi({
    ...shell,
    "GET /me": me("agent"),
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing() } }),
  });
  renderAt("/viewings/v1");
  expect(await screen.findByText("Waiting for an Admin to approve it.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.getByRole("button", { name: "Withdraw request" })).toBeTruthy();
});

test("TC-DASH-002.7 US-38 on Home: requests first; two for the same time as one card with 'Approve Tan', 'Approve Lim', 'Decline'", async () => {
  const calls = fakeApi({
    ...shell,
    "GET /me": me("admin", "a1"),
    "GET /home": () => ({
      status: 200,
      json: {
        role: "admin",
        today: "2099-03-16",
        viewingRequests: [
          viewing({ id: "t" }),
          viewing({
            id: "l",
            startsAt: "2099-03-20T06:15:00.000Z",
            assigned: person("u2", "Lim", "agent"),
            attending: person("u2", "Lim", "agent"),
          }),
        ],
        viewingsToday: [],
        viewingsToReassign: [],
        rent: { total: 0, items: [] },
        ended: { total: 0, items: [] },
        units: { occupied: 0, vacant: 1, notice_given: 0, reserved: 0, unavailable: 0 },
        deliveryProblems: 0,
      },
    }),
    "POST /viewings/t/approve": () => ({ status: 200, json: { viewing: viewing({ id: "t" }), declined: 1 } }),
  });
  renderAt("/");
  expect(await screen.findByText(/2 things need you/)).toBeTruthy();
  const section = screen.getByRole("heading", { name: "Viewing requests (2)" }).closest("section")!;
  expect(within(section).getByText("2 requests for the same time")).toBeTruthy();
  expect(
    within(section)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Approve Tan", "Approve Lim", "Decline"]);
  fireEvent.click(within(section).getByRole("button", { name: "Approve Tan" }));
  await waitFor(() => expect(calls.some((c) => c.route === "POST /viewings/t/approve")).toBe(true));
  expect(screen.queryByText("All clear")).toBeNull();
});

test("TC-DASH-001.2 an Agent's Home starts with their viewings", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("agent"),
    "GET /home": () => ({
      status: 200,
      json: {
        role: "agent",
        today: "2099-03-16",
        viewings: [viewing()],
        available: { vacant: 1, noticeGiven: 0 },
      },
    }),
    "GET /notifications?unread=true": () => ({ status: 200, json: { notifications: [], more: false } }),
  });
  renderAt("/");
  const section = (await screen.findByRole("heading", { name: "Your viewings" })).closest("section")!;
  expect(
    within(section)
      .getByRole("link", { name: /B-12-3, Residensi Aman/ })
      .getAttribute("href"),
  ).toBe("/viewings/v1");
  expect(within(section).getByText("Requested")).toBeTruthy();
});

test("TC-NOT-007.2 viewing notifications: unit, time and who asked; never the prospect; in 中文 too", async () => {
  const params = {
    unitNumber: "B-12-3",
    propertyName: "Residensi Aman",
    startsAt: "2027-03-20T06:00:00.000Z",
    durationMin: 30,
    byName: "Tan",
  };
  expect(notificationText(i18n.t, { kind: "viewing_requested", params })).toBe(
    "Viewing request from Tan: B-12-3, Residensi Aman, 20/03/2027 14:00",
  );
  expect(notificationText(i18n.t, { kind: "viewing_declined", params })).toBe(
    "Viewing request declined: B-12-3, Residensi Aman, 20/03/2027 14:00",
  );
  await i18n.changeLanguage("zh-CN");
  expect(notificationText(i18n.t, { kind: "viewing_approved", params })).toBe(
    "看房已批准：B-12-3, Residensi Aman，20/03/2027 14:00",
  );
});

test("TC-NOT-014.6 an Agent's empty notification list talks about viewings, not rent", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("agent"),
    "GET /notifications": () => ({ status: 200, json: { notifications: [], more: false } }),
  });
  renderAt("/notifications");
  expect(
    await screen.findByText("No notifications yet. News about your viewings appears here."),
  ).toBeTruthy();
  expect(screen.queryByText(/Rent reminders/)).toBeNull();
});
