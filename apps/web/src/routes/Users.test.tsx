import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const ADMIN = "01a00000-0000-7000-8000-00000000000a";
const LIM = "01a00000-0000-7000-8000-00000000000b";
const meAs = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: { id: ADMIN, email: "wong@example.com", displayName: "Wong", role, language: "en" },
    csrfToken: "csrf",
  },
});
const row = (over: object) => ({
  email: "x@example.com",
  role: "agent",
  status: "active",
  language: "en",
  totpEnrolled: true,
  lockedUntil: null,
  createdAt: "2027-03-01T00:00:00Z",
  lastSeenAt: "2027-03-16T00:58:00Z",
  activeSessions: 0,
  ...over,
});
const list = () => ({
  status: 200,
  json: {
    users: [
      row({ id: ADMIN, email: "wong@example.com", displayName: "Wong", role: "admin", activeSessions: 1 }),
      row({ id: LIM, email: "lim@example.com", displayName: "Lim", activeSessions: 2 }),
      row({
        id: "01a00000-0000-7000-8000-00000000000c",
        displayName: "Tan",
        status: "invited",
        totpEnrolled: false,
      }),
    ],
  },
});
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test("an Admin sees everyone with their status, and invites someone new", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /users": list,
    "POST /users/invitations": () => ({ status: 201, json: { user: {} } }),
  });
  renderAt("/users");

  const rows = await screen.findAllByRole("link", { name: /Wong|Lim|Tan/ });
  expect(rows.map((r) => r.textContent)).toEqual([
    expect.stringContaining("Wong · you"),
    expect.stringContaining("Sessions: 2"),
    expect.stringContaining("Invited"),
  ]);

  fireEvent.click(screen.getByRole("button", { name: "Invite someone" }));
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  expect(screen.getByText("Enter their name")).toBeTruthy();

  type(/^Email/, "chen@example.com");
  type(/^Name/, "Chen");
  fireEvent.click(screen.getByLabelText(/^Admin/));
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  expect(await screen.findByText(/Invitation sent to chen@example.com/)).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /users/invitations")?.body).toEqual({
    email: "chen@example.com",
    displayName: "Chen",
    role: "admin",
  });
});

test("an email that already has an account gets a clear message", async () => {
  fakeApi({
    "GET /me": meAs("admin"),
    "GET /users": list,
    "POST /users/invitations": () => ({ status: 409, json: { error: { code: "EMAIL_TAKEN" } } }),
  });
  renderAt("/users");
  fireEvent.click(await screen.findByRole("button", { name: "Invite someone" }));
  type("Email", "lim@example.com");
  type("Name", "Lim");
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Someone with this email already has an account or invitation.",
  );
});

test("an Agent has no Admin menu, and typing /users leads home", async () => {
  const calls = fakeApi({ "GET /me": meAs("agent") });
  renderAt("/users");
  expect(await screen.findByRole("heading", { name: "Hello, Wong" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Users and sessions" })).toBeNull();
  expect(calls.some((c) => c.route === "GET /users")).toBe(false);
});

test("sessions: this device is marked; another one can be signed out", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /users": list,
    [`GET /users/${LIM}/sessions`]: () => ({
      status: 200,
      json: {
        sessions: [
          {
            id: "s-phone",
            userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1",
            ip: "100.64.0.7",
            createdAt: "2027-03-15T00:00:00Z",
            lastSeenAt: "2027-03-16T00:58:00Z",
            current: false,
          },
        ],
      },
    }),
    "DELETE /sessions/s-phone": () => ({ status: 204 }),
  });
  renderAt(`/users/${LIM}`);

  const session = (await screen.findByText("Safari · iPhone")).closest(".row") as HTMLElement;
  // Malaysia time: 00:58 UTC is 08:58 in Kuala Lumpur.
  expect(within(session).getByText(/16\/03\/2027 08:58 · 100\.64\.0\.7/)).toBeTruthy();
  fireEvent.click(within(session).getByRole("button", { name: "Sign out Safari · iPhone" }));
  expect(await screen.findByText("Signed out on that device.")).toBeTruthy();
  expect(calls.some((c) => c.route === "DELETE /sessions/s-phone")).toBe(true);
});

test("deactivate needs a second, deliberate click; the last-Admin rule is explained", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /users": list,
    [`GET /users/${LIM}/sessions`]: () => ({ status: 200, json: { sessions: [] } }),
    [`POST /users/${LIM}/deactivate`]: () => ({ status: 200, json: { user: {} } }),
    [`PATCH /users/${LIM}`]: () => ({ status: 409, json: { error: { code: "LAST_ADMIN" } } }),
  });
  renderAt(`/users/${LIM}`);

  fireEvent.click(await screen.findByRole("button", { name: /^Deactivate/ }));
  expect(calls.some((c) => c.route.endsWith("/deactivate"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Yes, deactivate Lim" }));
  expect(await screen.findByText("Lim is deactivated.")).toBeTruthy();

  fireEvent.click(screen.getByLabelText(/^Admin/));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "UnitKeeper needs at least one active Admin. Make someone else an Admin first.",
  );
});

test("resetting 2FA warns to confirm with the person first", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /users": list,
    [`GET /users/${LIM}/sessions`]: () => ({ status: 200, json: { sessions: [] } }),
    [`POST /users/${LIM}/reset-totp`]: () => ({ status: 200, json: { user: {} } }),
  });
  renderAt(`/users/${LIM}`);

  fireEvent.click(await screen.findByRole("button", { name: /^Reset two-step verification/ }));
  expect(screen.getByText(/Only do this after confirming with Lim/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Yes, reset two-step verification" }));
  expect(await screen.findByText("Two-step verification reset for Lim.")).toBeTruthy();
  expect(calls.some((c) => c.route === `POST /users/${LIM}/reset-totp`)).toBe(true);
});
