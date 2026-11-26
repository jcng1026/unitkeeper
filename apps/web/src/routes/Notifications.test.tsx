import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-26 Notification centre (FR-NOT-014): the bell's count, the list, opening one, marking all read. Who sees
// which notification is the server's (tested there).

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const me =
  (language = "en") =>
  () => ({
    status: 200,
    json: {
      user: { id: "u1", email: "w@example.com", displayName: "Wong", role: "admin", language },
      csrfToken: "csrf",
    },
  });
const note = (id: string, kind: string, params: object, readAt: string | null = null) => ({
  id,
  kind,
  subjectId: null,
  forDate: "2027-03-16",
  params,
  link: "/units",
  createdAt: `2027-03-16T0${id.length}:00:00Z`,
  readAt,
});
const place = { unitNumber: "B-12-3", propertyName: "Residensi Aman", amountSen: 180000 };
const three = () => [
  note("n3", "rent_overdue", { ...place, daysOverdue: 3 }),
  note("n2", "rent_due", place),
  note("n1", "rent_d7", { ...place, dueDate: "2027-03-22" }),
];

test("TC-NOT-014.5 US-26 story: 3 unread show '3'; opening one marks it read and opens what it is about", async () => {
  let list = three();
  const calls = fakeApi({
    "GET /me": me(),
    "GET /notifications/unread-count": () => ({
      status: 200,
      json: { count: list.filter((n) => !n.readAt).length },
    }),
    "GET /notifications": () => ({ status: 200, json: { notifications: list, more: false } }),
    "POST /notifications/n3/read": () => {
      list = list.map((n) => (n.id === "n3" ? { ...n, readAt: "2027-03-16T03:00:00Z" } : n));
      return { status: 200, json: { notification: list[0] } };
    },
    "GET /units": () => ({ status: 200, json: { units: [] } }),
    "GET /properties": () => ({ status: 200, json: { properties: [] } }),
  });
  renderAt("/notifications");
  // The bell (sidebar and app bar) says how many are unread.
  expect((await screen.findAllByRole("link", { name: "Notifications, 3 unread" })).length).toBeGreaterThan(0);
  const first = await screen.findByRole("button", {
    name: /Rent overdue 3 days: B-12-3, Residensi Aman · RM 1,800.00/,
  });
  expect(screen.getByRole("button", { name: /Rent due today: B-12-3/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Rent due on 22\/03\/2027: B-12-3/ })).toBeTruthy();
  fireEvent.click(first);
  // Marked read, then off to the record it is about.
  await waitFor(() => expect(calls.some((c) => c.route === "POST /notifications/n3/read")).toBe(true));
  expect(await screen.findByRole("heading", { name: "Units" })).toBeTruthy();
  expect((await screen.findAllByRole("link", { name: "Notifications, 2 unread" })).length).toBeGreaterThan(0);
});

test("TC-NOT-014.6 'Mark all read' clears the badge; an already-read one opens without marking again", async () => {
  let list = [...three(), note("n0", "renewal", { ...place, endDate: "2028-01-14" }, "2027-03-10T01:00:00Z")];
  const calls = fakeApi({
    "GET /me": me(),
    "GET /notifications/unread-count": () => ({
      status: 200,
      json: { count: list.filter((n) => !n.readAt).length },
    }),
    "GET /notifications": () => ({ status: 200, json: { notifications: list, more: false } }),
    "POST /notifications/read-all": () => {
      list = list.map((n) => ({ ...n, readAt: n.readAt ?? "2027-03-16T03:00:00Z" }));
      return { status: 200, json: { marked: 3 } };
    },
  });
  renderAt("/notifications");
  fireEvent.click(await screen.findByRole("button", { name: "Mark all read" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull());
  expect((await screen.findAllByRole("link", { name: "Notifications" })).length).toBeGreaterThan(0);
  expect(
    screen.getByText("Tenancy ends on 14/01/2028: B-12-3, Residensi Aman. Time to talk about renewing."),
  ).toBeTruthy();
  expect(
    calls.filter((c) => c.route.startsWith("POST /notifications/") && c.route.endsWith("/read")),
  ).toEqual([]);
});

test("TC-NOT-014.7 no notifications yet: the page says what will appear there", async () => {
  fakeApi({
    "GET /me": me(),
    "GET /notifications/unread-count": () => ({ status: 200, json: { count: 0 } }),
    "GET /notifications": () => ({ status: 200, json: { notifications: [], more: false } }),
  });
  renderAt("/notifications");
  expect(
    await screen.findByText("No notifications yet. Rent reminders and updates appear here."),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
});

test("TC-NOT-009.2 each user reads them in their own language", async () => {
  fakeApi({
    "GET /me": me("zh-CN"),
    "GET /notifications/unread-count": () => ({ status: 200, json: { count: 1 } }),
    "GET /notifications": () => ({ status: 200, json: { notifications: [three()[0]], more: false } }),
  });
  renderAt("/notifications");
  const list = (await screen.findByRole("heading", { name: "通知" })).closest("div")!
    .parentElement as HTMLElement;
  expect(await within(list).findByText("租金逾期 3 天：B-12-3, Residensi Aman · RM 1,800.00")).toBeTruthy();
});

test("TC-NOT-012.2 Admins see an email delivery problem on Home; Agents' Home never asks", async () => {
  fakeApi({
    "GET /me": me(),
    "GET /notifications/unread-count": () => ({ status: 200, json: { count: 0 } }),
    // Home (US-33) brings the count with the rest of the Admin's day.
    "GET /home": () => ({
      status: 200,
      json: {
        role: "admin",
        today: "2027-03-16",
        viewingRequests: [],
        viewingsToday: [],
        viewingsToReassign: [],
        rent: { total: 0, items: [] },
        ended: { total: 0, items: [] },
        units: { occupied: 0, vacant: 0, notice_given: 0, reserved: 0, unavailable: 0 },
        deliveryProblems: 2,
      },
    }),
  });
  renderAt("/");
  expect(
    await screen.findByText(/Delivery problem: 2 reminder emails couldn't be sent after 3 tries/),
  ).toBeTruthy();

  const calls = fakeApi({
    "GET /me": () => ({
      status: 200,
      json: {
        user: { id: "u2", email: "t@example.com", displayName: "Tan", role: "agent", language: "en" },
        csrfToken: "csrf",
      },
    }),
    "GET /notifications/unread-count": () => ({ status: 200, json: { count: 0 } }),
  });
  renderAt("/");
  expect(await screen.findByRole("heading", { name: "Hello, Tan" })).toBeTruthy();
  expect(calls.some((c) => c.route.includes("delivery-problems"))).toBe(false);
});
