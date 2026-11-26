import { screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-33 Home (FR-DASH-001/002, FR-TEN-007; Figma board 7). What each role gets is the server's (apps/api
// home.int.test.ts); here, how Home shows it.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const me =
  (role: "admin" | "agent", name: string, language = "en") =>
  () => ({
    status: 200,
    json: {
      user: { id: "u1", email: "x@example.com", displayName: name, role, language },
      csrfToken: "c",
    },
  });
const shell = { "GET /notifications/unread-count": () => ({ status: 200, json: { count: 0 } }) };
const units = { occupied: 6, vacant: 3, notice_given: 1, reserved: 0, unavailable: 2 };
const adminHome = (extra: object = {}) => ({
  status: 200,
  json: {
    role: "admin",
    today: "2027-12-12",
    viewingRequests: [],
    viewingsToday: [],
    viewingsToReassign: [],
    rent: {
      total: 3,
      items: [
        {
          tenancyId: "t1",
          unitNumber: "B-15-6",
          propertyName: "Residensi Aman",
          renterName: "Lee Mei Ling",
          amountSen: 210000,
          dueDate: "2027-12-09",
          daysOverdue: 3,
        },
        {
          tenancyId: "t2",
          unitNumber: "A-03-2",
          propertyName: "Residensi Aman",
          renterName: "Ali bin Abu",
          amountSen: 180000,
          dueDate: "2027-12-15",
          daysOverdue: 0,
        },
        {
          tenancyId: "t3",
          unitNumber: "14",
          propertyName: "Taman Melati",
          renterName: null,
          amountSen: 135000,
          dueDate: "2027-12-12",
          daysOverdue: 0,
        },
      ],
    },
    ended: {
      total: 1,
      items: [
        {
          tenancyId: "t9",
          unitNumber: "C-08-1",
          propertyName: "Residensi Aman",
          renterName: "Kumar a/l Raju",
          endDate: "2027-11-30",
        },
      ],
    },
    units,
    deliveryProblems: 0,
    ...extra,
  },
});

test("TC-DASH-002.3 US-33 Admin, a busy day: the day, how many things, rent, decisions and units", async () => {
  fakeApi({ ...shell, "GET /me": me("admin", "Jayce"), "GET /home": () => adminHome() });
  renderAt("/");
  expect(await screen.findByText("Sunday 12 December · 4 things need you")).toBeTruthy();

  const rent = screen.getByRole("heading", { name: "Rent" }).closest("section")!;
  const rows = within(rent).getAllByRole("link");
  expect(rows.map((r) => r.textContent)).toEqual([
    "B-15-6 · Lee Mei LingOverdue 3 days · Residensi AmanRM 2,100.00",
    "A-03-2 · Ali bin AbuDue 15 Dec · in 3 days · Residensi AmanRM 1,800.00",
    "14Due today · Taman MelatiRM 1,350.00",
  ]);
  expect(rows[0]!.getAttribute("href")).toBe("/tenancies/t1");

  const decide = screen.getByRole("heading", { name: "Needs a decision" }).closest("section")!;
  expect(within(decide).getByRole("link").textContent).toBe(
    "C-08-1 · Kumar a/l RajuEnded 30 Nov, not closed · Residensi AmanRecord move-out or renew",
  );

  const tiles = screen.getByRole("heading", { name: "Units" }).closest("section")!;
  const occupied = within(tiles).getByRole("link", { name: /6\s*Occupied/ });
  expect(occupied.getAttribute("href")).toBe("/units?status=occupied");
  expect(within(tiles).getByRole("link", { name: "All units" }).getAttribute("href")).toBe("/units");
  expect(screen.getByText("Reminder emails: all fine.")).toBeTruthy();
  expect(screen.queryByText("All clear")).toBeNull();
});

test("TC-DASH-002.4 a quiet day: All clear, no empty sections; a delivery problem counts as a thing", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("admin", "Jayce"),
    "GET /home": () => adminHome({ rent: { total: 0, items: [] }, ended: { total: 0, items: [] } }),
  });
  renderAt("/");
  expect(await screen.findByText("Sunday 12 December · nothing needs you today")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "All clear" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Rent" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Needs a decision" })).toBeNull();
  expect(screen.getByRole("heading", { name: "Units" })).toBeTruthy();
});

test("TC-DASH-002.5 a delivery problem: shown, counted, and no All clear", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("admin", "Jayce"),
    "GET /home": () =>
      adminHome({ rent: { total: 0, items: [] }, ended: { total: 0, items: [] }, deliveryProblems: 2 }),
  });
  renderAt("/");
  expect(await screen.findByText("Sunday 12 December · 1 thing needs you")).toBeTruthy();
  expect(screen.getByText(/Delivery problem: 2 reminder emails/)).toBeTruthy();
  expect(screen.queryByText("All clear")).toBeNull();
  expect(screen.queryByText("Reminder emails: all fine.")).toBeNull();
});

test("TC-DASH-001 US-33 Agent: units available (opens the list) and unread notifications; nothing about rent", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("agent", "Lim"),
    // More unread than the one shown: the heading gives the badge's count.
    "GET /notifications/unread-count": () => ({ status: 200, json: { count: 31 } }),
    "GET /home": () => ({
      status: 200,
      json: {
        role: "agent",
        today: "2027-12-12",
        viewings: [],
        available: { vacant: 3, noticeGiven: 1 },
      },
    }),
    "GET /notifications?unread=true": () => ({
      status: 200,
      json: {
        notifications: [
          {
            id: "n1",
            kind: "other_kind",
            subjectId: null,
            forDate: "2027-12-12",
            params: {},
            link: null,
            createdAt: "2027-12-12T01:00:00Z",
            readAt: null,
          },
        ],
        more: false,
      },
    }),
  });
  renderAt("/");
  expect(await screen.findByText("Sunday 12 December")).toBeTruthy();
  const available = await screen.findByRole("link", { name: /4 units available/ });
  expect(available.textContent).toContain("3 vacant · 1 notice given · tap to see them");
  expect(available.getAttribute("href")).toBe("/units");
  expect(await screen.findByRole("heading", { name: "Notifications (31)" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Rent" })).toBeNull();
  expect(screen.queryByText(/need you/)).toBeNull();
});

test("TC-DASH-002.6 in 中文", async () => {
  fakeApi({ ...shell, "GET /me": me("admin", "Jayce", "zh-CN"), "GET /home": () => adminHome() });
  renderAt("/");
  expect(await screen.findByRole("heading", { name: "租金" })).toBeTruthy();
  expect(screen.getByText("逾期 3 天")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "需要决定" })).toBeTruthy();
  expect(screen.getByText("记录搬出或续约")).toBeTruthy();
});
