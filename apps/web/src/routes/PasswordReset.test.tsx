import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test("a used or unknown reset link says so when the page opens, with a way to ask for a new one", async () => {
  fakeApi({
    "GET /auth/password-reset/used": () => ({ status: 404, json: { error: { code: "RESET_INVALID" } } }),
  });
  renderAt("/reset/used");

  expect(await screen.findByRole("heading", { name: "This reset link can't be used" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("This reset link was already used or is not valid.");
  expect(screen.getByRole("link", { name: "Ask for a new link" }).getAttribute("href")).toBe("/forgot");
  // No form to fill in for nothing.
  expect(screen.queryByLabelText("New password")).toBeNull();
});

test("a valid link shows the form; if it expires before sending, the same help appears", async () => {
  const calls = fakeApi({
    "GET /auth/password-reset/fresh": () => ({ status: 200, json: { valid: true } }),
    "POST /auth/password-reset/fresh": () => ({ status: 410, json: { error: { code: "RESET_EXPIRED" } } }),
  });
  renderAt("/reset/fresh");

  await screen.findByRole("heading", { name: "Choose a new password" });
  type("New password", "nasi-lemak-sambal-pedas");
  type("Type it again", "nasi-lemak-sambal-pedas");
  fireEvent.click(screen.getByRole("button", { name: "Set new password" }));

  expect(await screen.findByRole("heading", { name: "This reset link can't be used" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe(
    "This reset link has expired (links work for 1 hour). Ask for a new one.",
  );
  expect(calls.find((c) => c.route === "POST /auth/password-reset/fresh")?.body).toEqual({
    password: "nasi-lemak-sambal-pedas",
  });
});
