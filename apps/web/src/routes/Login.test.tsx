import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n, { resources } from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test("NFR-LOC-001 English and Chinese have exactly the same keys", () => {
  expect(Object.keys(resources["zh-CN"].translation).sort()).toEqual(
    Object.keys(resources.en.translation).sort(),
  );
});

test("shows the guided sign-in in English and switches to Chinese", () => {
  fakeApi({});
  renderAt("/login");
  expect(screen.getByRole("heading", { name: "Sign in with your invited email" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "中文" }));
  expect(screen.getByRole("heading", { name: "使用受邀邮箱登录" })).toBeTruthy();
});

test("empty submit shows an error under each field and sends nothing", () => {
  const calls = fakeApi({});
  renderAt("/login");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByText("Enter your email address")).toBeTruthy();
  expect(screen.getByText("Enter your password")).toBeTruthy();
  expect(calls).toHaveLength(0);
});

test("show password toggles the input type", () => {
  fakeApi({});
  renderAt("/login");
  const input = screen.getByLabelText("Password") as HTMLInputElement;
  expect(input.type).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  expect(input.type).toBe("text");
});

test("a wrong password shows the API's message and clears the password", async () => {
  fakeApi({ "POST /auth/login": () => ({ status: 401, json: { error: { code: "INVALID_CREDENTIALS" } } }) });
  renderAt("/login");
  type("Email", "tan@example.com");
  type("Password", "not-my-password");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));

  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Email or password is incorrect. After 5 tries the account locks for 15 minutes.",
  );
  expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
});

test("password accepted → code step; a pasted code is sent with 'trust this device' → home", async () => {
  const calls = fakeApi({
    "POST /auth/login": () => ({ status: 200, json: { totpRequired: true } }),
    "POST /auth/login/totp": () => ({ status: 200, json: { csrfToken: "csrf-1" } }),
    "GET /me": () => ({
      status: 200,
      json: {
        user: { id: "u1", email: "tan@example.com", displayName: "Tan", role: "agent", language: "en" },
        csrfToken: "csrf-1",
      },
    }),
  });
  renderAt("/login");
  type("Email", "tan@example.com");
  type("Password", "kopi-o-kosong-at-7am");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));

  await screen.findByRole("heading", { name: "Enter the code from your authenticator app" });
  expect(screen.getByText("Signing in as tan@example.com.")).toBeTruthy();

  // Pasting "482 913" into the first box fills all six.
  fireEvent.paste(screen.getByLabelText("Digit 1"), { clipboardData: { getData: () => "482 913" } });
  expect((screen.getByLabelText("Digit 6") as HTMLInputElement).value).toBe("3");
  fireEvent.click(screen.getByLabelText("Trust this device for 30 days"));
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));

  await screen.findByRole("heading", { name: "Hello, Tan" });
  expect(calls.find((c) => c.route === "POST /auth/login/totp")?.body).toEqual({
    code: "482913",
    trustDevice: true,
  });
});

test("a wrong code shows the message, empties the boxes and puts the cursor back in the first", async () => {
  fakeApi({
    "POST /auth/login/totp": () => ({ status: 400, json: { error: { code: "TOTP_INVALID" } } }),
  });
  renderAt("/login/code");
  fireEvent.paste(screen.getByLabelText("Digit 1"), { clipboardData: { getData: () => "000000" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "That code did not work. Enter the newest code from your app.",
  );
  expect((screen.getByLabelText("Digit 1") as HTMLInputElement).value).toBe("");
  expect(document.activeElement).toBe(screen.getByLabelText("Digit 1"));
});

test("a recovery code can be used instead; a wrong one gets its own message", async () => {
  const calls = fakeApi({
    "POST /auth/login/totp": () => ({ status: 400, json: { error: { code: "TOTP_INVALID" } } }),
  });
  renderAt("/login/code");
  fireEvent.click(screen.getByRole("button", { name: "Use a recovery code" }));
  type("Recovery code", " abcde-fghjk ");
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "That recovery code did not work. Check it, or try another: each one works only once.",
  );
  expect(calls.at(-1)?.body).toEqual({ recoveryCode: "abcde-fghjk", trustDevice: false });
});

test("visiting the app while signed out goes to the login page", async () => {
  fakeApi({ "GET /me": () => ({ status: 401, json: { error: { code: "UNAUTHENTICATED" } } }) });
  renderAt("/");
  expect(await screen.findByRole("heading", { name: "Sign in with your invited email" })).toBeTruthy();
});

test("sign out, then sign in again: lands on home, not back on the login page", async () => {
  let signedIn = true;
  const me = {
    user: { id: "u1", email: "tan@example.com", displayName: "Tan", role: "agent", language: "en" },
    csrfToken: "csrf-1",
  };
  fakeApi({
    "GET /me": () =>
      signedIn ? { status: 200, json: me } : { status: 401, json: { error: { code: "UNAUTHENTICATED" } } },
    "POST /auth/logout": () => {
      signedIn = false;
      return { status: 204 };
    },
    "POST /auth/login": () => ({ status: 200, json: { totpRequired: true } }),
    "POST /auth/login/totp": () => {
      signedIn = true;
      return { status: 200, json: { csrfToken: "csrf-2" } };
    },
  });
  renderAt("/");
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
  await screen.findByRole("heading", { name: "Sign in with your invited email" });

  type("Email", "tan@example.com");
  type("Password", "kopi-o-kosong-at-7am");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.paste(await screen.findByLabelText("Digit 1"), { clipboardData: { getData: () => "482913" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));

  // The cache still remembered "signed out"; it must ask the API again instead of bouncing to /login.
  expect(await screen.findByRole("heading", { name: "Hello, Tan" })).toBeTruthy();
});
