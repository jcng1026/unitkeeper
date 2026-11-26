import { fireEvent, screen, waitFor } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@unitkeeper/shared";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";
import { notificationText } from "./Notifications.tsx";

// US-34 Settings (FR-SET-001/002) and US-23's digest line in the notification centre. What is valid and who may
// change it is checked by the server too (apps/api settings.int.test.ts).

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const me = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "w@example.com", displayName: "Wong", role, language: "en" },
    csrfToken: "csrf",
  },
});
const shell = {
  "GET /notifications/unread-count": () => ({ status: 200, json: { count: 0 } }),
};

test("TC-SET-002.3 US-34 story: change the run time to 08:30, save, and see it applies from the next run", async () => {
  const calls = fakeApi({
    ...shell,
    "GET /me": me("admin"),
    "GET /settings": () => ({ status: 200, json: { settings: DEFAULT_SETTINGS } }),
    "PATCH /settings": (body) => ({
      status: 200,
      json: { settings: { ...DEFAULT_SETTINGS, ...(body as object) } },
    }),
  });
  renderAt("/settings");
  const time = (await screen.findByLabelText(/^Daily reminder time/)) as HTMLInputElement;
  expect(time.value).toBe("09:00");
  expect((screen.getByLabelText("Rent reminder, days before due") as HTMLInputElement).value).toBe("7");
  expect((screen.getByLabelText("Renewal reminder, days before end") as HTMLInputElement).value).toBe("60");
  expect((screen.getByLabelText("Retention prompt after (years)") as HTMLInputElement).value).toBe("7");

  fireEvent.change(time, { target: { value: "08:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("status")).textContent).toBe(
    "Settings saved. They apply from the next daily run.",
  );
  expect(calls.find((c) => c.route === "PATCH /settings")?.body).toEqual({
    ...DEFAULT_SETTINGS,
    runTime: "08:30",
  });
});

test("TC-SET-003.2 days out of range or not whole: the field says what is allowed, and nothing is saved", async () => {
  const calls = fakeApi({
    ...shell,
    "GET /me": me("admin"),
    "GET /settings": () => ({ status: 200, json: { settings: DEFAULT_SETTINGS } }),
  });
  renderAt("/settings");
  fireEvent.change(await screen.findByLabelText("Rent reminder, days before due"), {
    target: { value: "30" },
  });
  fireEvent.change(screen.getByLabelText("Renewal reminder, days before end"), { target: { value: "2.5" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Enter a whole number of days from 1 to 28")).toBeTruthy();
  expect(screen.getByText("Enter a whole number of days from 14 to 180")).toBeTruthy();
  expect(calls.some((c) => c.route === "PATCH /settings")).toBe(false);
});

test("TC-SET-004 Settings is under More and in the sidebar for an Admin", async () => {
  fakeApi({ ...shell, "GET /me": me("admin") });
  renderAt("/more");
  expect((await screen.findAllByRole("link", { name: "Settings" })).length).toBe(2);
});

test("TC-SET-005.2 an Agent opening /settings is sent Home, with no Settings anywhere", async () => {
  const calls = fakeApi({ ...shell, "GET /me": me("agent") });
  renderAt("/settings");
  expect(await screen.findByRole("heading", { name: "Hello, Wong" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  await waitFor(() => expect(calls.some((c) => c.route === "GET /settings")).toBe(false));
});

test("TC-NOT-005.2 US-23 the digest in the notification centre lists only what has something in it", async () => {
  const digest = { counts: { due: 2, overdue: 1, renewals: 0, ended: 1 } };
  expect(notificationText(i18n.t, { kind: "digest", params: digest })).toBe(
    "Today: 2 rents due soon, 1 overdue, 1 ended but not closed",
  );
  await i18n.changeLanguage("zh-CN");
  expect(notificationText(i18n.t, { kind: "digest", params: digest })).toBe(
    "今日：2 笔租金即将到期，1 笔逾期，1 份已结束但未结算",
  );
});
