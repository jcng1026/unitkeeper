import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

test("FR-AUTH-013: after an Admin reset 2FA, the password leads to setting it up again", async () => {
  const codes = Array.from({ length: 10 }, (_, i) => `new${i}0-abcde`);
  const calls = fakeApi({
    "POST /auth/login": () => ({
      status: 200,
      json: {
        totpRequired: false,
        enrolmentRequired: true,
        totp: { qr: "data:image/png;base64,AAAA", secret: "JBSWY3DPEHPK3PXP" },
      },
    }),
    "POST /auth/totp/enrol": () => ({ status: 200, json: { recoveryCodes: codes, csrfToken: "c" } }),
  });
  renderAt("/login");
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "lim@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "kopi-o-kosong-at-7am" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));

  expect(await screen.findByText(/An Admin reset your two-step verification/)).toBeTruthy();
  expect(screen.getByRole("img", { name: "QR code for UnitKeeper · lim@example.com" })).toBeTruthy();
  fireEvent.paste(screen.getByLabelText("Digit 1"), { clipboardData: { getData: () => "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));

  expect(await screen.findByRole("heading", { name: "Save your recovery codes" })).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /auth/totp/enrol")?.body).toEqual({ code: "123456" });
});

test("opening the setup page without signing in first explains what to do", () => {
  fakeApi({});
  renderAt("/login/setup");
  expect(screen.getByText(/Sign in again to get a new QR code/)).toBeTruthy();
});
