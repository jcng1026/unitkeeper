import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-05 Choose my language (FR-AUTH-014) in the web app.
//
// ✍️  YOUR STORY. These tests are written first and fail until you build it.
// The guide is docs/learning/us-05-language.md. Run just this file with:
//   npx vitest run src/routes/Language.test.tsx --root apps/web

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const ADMIN = "01a00000-0000-7000-8000-00000000000a";
const meWith = (language: "en" | "zh-CN") => () => ({
  status: 200,
  json: {
    user: { id: ADMIN, email: "wong@example.com", displayName: "Wong", role: "admin", language },
    csrfToken: "csrf",
  },
});

/** The switch inside the app: a group named "Language" (语言) with EN / 中文 buttons, like on the sign-in page. */
function languageSwitch(name: string | RegExp = /Language|语言/): HTMLElement {
  const [first] = screen.getAllByRole("group", { name });
  if (!first) throw new Error("No language switch on the page");
  return first;
}

test("TC-AUTH-014.3 after signing in (or reloading), the app uses the language saved for this user", async () => {
  fakeApi({ "GET /me": meWith("zh-CN") });
  renderAt("/");
  // The page starts in English (beforeEach), but this user chose 简体中文 earlier.
  expect(await screen.findByRole("heading", { name: "您好，Wong" })).toBeTruthy();
  expect(document.documentElement.lang).toBe("zh-CN");
});

test("TC-AUTH-014.4 switching inside the app changes everything at once and saves the choice", async () => {
  const calls = fakeApi({
    "GET /me": meWith("en"),
    "PATCH /me": () => ({
      status: 200,
      json: {
        user: { id: ADMIN, email: "wong@example.com", displayName: "Wong", role: "admin", language: "zh-CN" },
      },
    }),
  });
  renderAt("/");
  await screen.findByRole("heading", { name: "Hello, Wong" });

  fireEvent.click(within(languageSwitch()).getByRole("button", { name: "中文" }));
  expect(await screen.findByRole("heading", { name: "您好，Wong" })).toBeTruthy();
  const patch = calls.find((c) => c.route === "PATCH /me");
  expect(patch?.body).toEqual({ language: "zh-CN" });
  // A write like any other: it carries the CSRF token.
  expect(patch?.headers["x-csrf-token"]).toBe("csrf");
  // The button shows which language is on.
  expect(within(languageSwitch()).getByRole("button", { name: "中文" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
});

test("TC-AUTH-014.5 switching keeps what you have typed", async () => {
  fakeApi({
    "GET /me": meWith("en"),
    "GET /users": () => ({ status: 200, json: { users: [] } }),
    "PATCH /me": () => ({
      status: 200,
      json: {
        user: { id: ADMIN, email: "wong@example.com", displayName: "Wong", role: "admin", language: "zh-CN" },
      },
    }),
  });
  renderAt("/users");
  fireEvent.click(await screen.findByRole("button", { name: "Invite someone" }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "chen@example.com" } });

  fireEvent.click(within(languageSwitch()).getByRole("button", { name: "中文" }));
  // Same field, now labelled in Chinese, still holding what was typed.
  const email = (await screen.findByLabelText("电子邮箱")) as HTMLInputElement;
  expect(email.value).toBe("chen@example.com");
});

test("on a phone the switch is on the More page", async () => {
  fakeApi({ "GET /me": meWith("en") });
  renderAt("/more");
  await screen.findByRole("heading", { name: "More" });
  // One in the sidebar (hidden on phones by CSS) and one on the More page itself.
  expect(screen.getAllByRole("group", { name: "Language" })).toHaveLength(2);
});

test("if saving fails, the screen switches back, so it always matches what is saved", async () => {
  fakeApi({
    "GET /me": meWith("en"),
    "PATCH /me": () => ({ status: 500, json: { error: { code: "INTERNAL" } } }),
  });
  renderAt("/");
  await screen.findByRole("heading", { name: "Hello, Wong" });
  fireEvent.click(within(languageSwitch()).getByRole("button", { name: "中文" }));
  expect(await screen.findByRole("heading", { name: "Hello, Wong" })).toBeTruthy();
  expect(document.documentElement.lang).toBe("en");
});
