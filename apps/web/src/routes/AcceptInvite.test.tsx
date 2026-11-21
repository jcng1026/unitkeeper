import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const invitation = {
  status: 200,
  json: { invitation: { email: "lim@example.com", displayName: "Lim", role: "agent", language: "en" } },
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test("US-02: password → QR and first code → ten recovery codes, saved before continuing", async () => {
  const codes = Array.from({ length: 10 }, (_, i) => `code${i}-abcde`);
  const calls = fakeApi({
    "GET /auth/invitations/tok-1": () => invitation,
    "POST /auth/invitations/tok-1/accept": () => ({
      status: 200,
      json: { totp: { qr: "data:image/png;base64,AAAA", secret: "JBSWY3DPEHPK3PXP" } },
    }),
    "POST /auth/totp/enrol": () => ({ status: 200, json: { recoveryCodes: codes, csrfToken: "c" } }),
  });
  renderAt("/invite/tok-1");

  expect(await screen.findByRole("heading", { name: "Welcome, Lim" })).toBeTruthy();
  type("New password", "teh-tarik-kurang-manis");
  type("Type it again", "teh-tarik-kurang-manis");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));

  expect(await screen.findByRole("img", { name: "QR code for UnitKeeper · lim@example.com" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Can't scan? Type a key instead" }));
  expect(screen.getByText("JBSW Y3DP EHPK 3PXP")).toBeTruthy();
  fireEvent.paste(screen.getByLabelText("Digit 1"), { clipboardData: { getData: () => "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));

  expect(await screen.findByRole("heading", { name: "Save your recovery codes" })).toBeTruthy();
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(expect.arrayContaining(codes));
  // No clipboard (or access refused): say so instead of pretending the codes were copied.
  fireEvent.click(screen.getByRole("button", { name: "Copy codes" }));
  expect(
    await screen.findByText(
      "Couldn't copy. Select the codes above and copy them by hand, or write them down.",
    ),
  ).toBeTruthy();
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  fireEvent.click(screen.getByRole("button", { name: "Copy codes" }));
  expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith(codes.join("\n"));

  const open = screen.getByRole("button", { name: "Open UnitKeeper" }) as HTMLButtonElement;
  expect(open.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("I have saved my recovery codes"));
  expect(open.disabled).toBe(false);

  expect(calls.find((c) => c.route === "POST /auth/invitations/tok-1/accept")?.body).toEqual({
    password: "teh-tarik-kurang-manis",
  });
  expect(calls.find((c) => c.route === "POST /auth/totp/enrol")?.body).toEqual({ code: "123456" });
});

test("short or mismatched passwords are caught before sending; a common one is refused by the API", async () => {
  const calls = fakeApi({
    "GET /auth/invitations/tok-2": () => invitation,
    "POST /auth/invitations/tok-2/accept": () => ({
      status: 400,
      json: {
        error: { code: "PASSWORD_COMMON", details: { fields: [{ path: "password", code: "common" }] } },
      },
    }),
  });
  renderAt("/invite/tok-2");
  await screen.findByRole("heading", { name: "Welcome, Lim" });

  type("New password", "short");
  type("Type it again", "shorter");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByText("Use at least 12 characters")).toBeTruthy();
  expect(screen.getByText("The two passwords are different")).toBeTruthy();
  expect(calls.filter((c) => c.route.startsWith("POST"))).toHaveLength(0);

  type("New password", "password123456");
  type("Type it again", "password123456");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("This password is too common. Choose another.")).toBeTruthy();
});

test("an expired invitation explains what to do instead of showing the form", async () => {
  fakeApi({
    "GET /auth/invitations/old": () => ({ status: 410, json: { error: { code: "INVITATION_EXPIRED" } } }),
  });
  renderAt("/invite/old");
  expect(await screen.findByText("This invitation has expired (links work for 72 hours).")).toBeTruthy();
  expect(screen.getByText("Ask the Admin who invited you to send a new invitation.")).toBeTruthy();
  expect(screen.queryByLabelText("New password")).toBeNull();
});
