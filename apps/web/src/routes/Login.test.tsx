import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import i18n, { resources } from "../i18n.ts";
import { Login } from "./Login.tsx";

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))),
  );
});

test("NFR-LOC-001 English and Chinese have exactly the same keys", () => {
  expect(Object.keys(resources["zh-CN"].translation).sort()).toEqual(
    Object.keys(resources.en.translation).sort(),
  );
});

test("shows the guided sign-in in English and switches to Chinese", () => {
  render(<Login />);
  expect(screen.getByRole("heading", { name: "Sign in with your invited email" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "中文" }));
  expect(screen.getByRole("heading", { name: "使用受邀邮箱登录" })).toBeTruthy();
});

test("empty submit shows an error under each field", () => {
  render(<Login />);
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByText("Enter your email address")).toBeTruthy();
  expect(screen.getByText("Enter your password")).toBeTruthy();
});

test("show password toggles the input type", () => {
  render(<Login />);
  const input = screen.getByLabelText("Password") as HTMLInputElement;
  expect(input.type).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  expect(input.type).toBe("text");
});
