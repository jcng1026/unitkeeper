import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-09 Unit status, manual part (FR-PROP-005), on the unit page. Which moves are allowed is the server's
// decision (shared rule, tested there and in the API); the page offers what it is told and shows the history.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const UNIT = "01a00000-0000-7000-8000-0000000000c1";
const me = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "wong@example.com", displayName: "Wong", role, language: "en" },
    csrfToken: "csrf",
  },
});
const unitWith = (status: string, statusOptions: string[]) => ({
  id: UNIT,
  propertyId: "p1",
  propertyName: "Residensi Aman",
  unitNumber: "B-12-3",
  floor: null,
  type: null,
  bedrooms: null,
  bathrooms: null,
  builtUpSqft: null,
  furnishing: null,
  askingRentSen: null,
  notes: null,
  status,
  statusChangedAt: "2027-03-01T00:00:00Z",
  statusOptions,
});
const created = {
  id: "h1",
  fromStatus: null,
  toStatus: "vacant",
  reason: null,
  changedAt: "2027-01-10T02:00:00Z",
  changedBy: "Wong",
};
const historySection = () =>
  screen.getByRole("heading", { name: "Status history" }).closest("section") as HTMLElement;

test("TC-PROP-005.3 an Admin reserves a vacant unit with a reason; the page shows the new status and history", async () => {
  let saved = false;
  const reserved = {
    id: "h2",
    fromStatus: "vacant",
    toStatus: "reserved",
    reason: "Booking fee paid",
    changedAt: "2027-03-16T01:00:00Z",
    changedBy: "Wong",
  };
  const calls = fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({
      status: 200,
      json: {
        unit: saved ? unitWith("reserved", ["vacant"]) : unitWith("vacant", ["reserved", "unavailable"]),
      },
    }),
    [`GET /units/${UNIT}/status-history`]: () => ({
      status: 200,
      json: { history: saved ? [reserved, created] : [created] },
    }),
    [`POST /units/${UNIT}/status`]: () => {
      saved = true;
      return { status: 200, json: { unit: unitWith("reserved", ["vacant"]) } };
    },
  });
  renderAt(`/units/${UNIT}`);

  const select = await screen.findByLabelText("New status");
  expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
    "Choose…",
    "Reserved",
    "Unavailable",
  ]);
  expect(await within(historySection()).findByText("Unit added · Wong · 10/01/2027 10:00")).toBeTruthy();

  fireEvent.change(select, { target: { value: "reserved" } });
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Booking fee paid" } });
  fireEvent.click(screen.getByRole("button", { name: "Save status" }));

  expect(await within(historySection()).findByText("“Booking fee paid”")).toBeTruthy();
  expect(calls.find((c) => c.route === `POST /units/${UNIT}/status`)?.body).toEqual({
    status: "reserved",
    reason: "Booking fee paid",
  });
  // The page now offers the way back, and the form is cleared.
  const after = screen.getByLabelText("New status") as HTMLSelectElement;
  expect(after.value).toBe("");
  expect([...after.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Choose…", "Vacant"]);
});

test("an automatic change shows as 'Automatic'; with no manual move possible there is no form", async () => {
  fakeApi({
    "GET /me": me("admin"),
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit: unitWith("vacant", []) } }),
    [`GET /units/${UNIT}/status-history`]: () => ({
      status: 200,
      json: {
        history: [
          {
            id: "h3",
            fromStatus: "occupied",
            toStatus: "vacant",
            reason: null,
            changedAt: "2027-06-01T00:00:00Z",
            changedBy: null,
          },
          created,
        ],
      },
    }),
  });
  renderAt(`/units/${UNIT}`);
  await screen.findByRole("heading", { name: "Status history" });
  expect(await within(historySection()).findByText("Automatic · 01/06/2027 08:00")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Change status" })).toBeNull();
});

test("someone else changed it first: the refusal shows, the unit is reloaded, the old pick is dropped", async () => {
  let reloads = 0;
  fakeApi({
    "GET /me": me("admin"),
    // The page opened on Vacant; meanwhile someone made it Reserved.
    [`GET /units/${UNIT}`]: () => ({
      status: 200,
      json: {
        unit:
          ++reloads === 1
            ? unitWith("vacant", ["reserved", "unavailable"])
            : unitWith("reserved", ["vacant"]),
      },
    }),
    [`GET /units/${UNIT}/status-history`]: () => ({ status: 200, json: { history: [created] } }),
    [`POST /units/${UNIT}/status`]: () => ({
      status: 409,
      json: { error: { code: "STATUS_NOT_ALLOWED", details: { from: "reserved", to: "unavailable" } } },
    }),
  });
  renderAt(`/units/${UNIT}`);
  fireEvent.change(await screen.findByLabelText("New status"), { target: { value: "unavailable" } });
  fireEvent.click(screen.getByRole("button", { name: "Save status" }));
  expect(await screen.findByText(/That change isn't possible from the unit's current status/)).toBeTruthy();
  expect(reloads).toBe(2);
  // "Unavailable" is no longer offered from Reserved: nothing is picked, so it can't be sent again by accident.
  await waitFor(() => expect((screen.getByLabelText("New status") as HTMLSelectElement).value).toBe(""));
  expect((screen.getByRole("button", { name: "Save status" }) as HTMLButtonElement).disabled).toBe(true);
});

test("TC-PROP-004.7 the app's own reasons show in the reader's language; an Admin's words as written", async () => {
  // The page follows the signed-in user's language.
  fakeApi({
    "GET /me": () => {
      const res = me("admin")();
      return { ...res, json: { ...res.json, user: { ...res.json.user, language: "zh-CN" } } };
    },
    [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit: unitWith("occupied", ["notice_given"]) } }),
    [`GET /units/${UNIT}/status-history`]: () => ({
      status: 200,
      json: {
        history: [
          {
            id: "h5",
            fromStatus: "vacant",
            toStatus: "occupied",
            reason: "Tenancy started",
            changedAt: "2027-06-01T00:00:00Z",
            changedBy: null,
          },
          {
            id: "h4",
            fromStatus: "occupied",
            toStatus: "vacant",
            reason: "Renter moved out",
            changedAt: "2027-05-01T00:00:00Z",
            changedBy: null,
          },
          // Typed by an Admin: shown as typed, even when it happens to match.
          {
            id: "h3",
            fromStatus: "vacant",
            toStatus: "reserved",
            reason: "Tenancy started",
            changedAt: "2027-04-01T00:00:00Z",
            changedBy: "Wong",
          },
          created,
        ],
      },
    }),
  });
  renderAt(`/units/${UNIT}`);
  const box = (await screen.findByRole("heading", { name: "状态记录" })).closest("section") as HTMLElement;
  expect(await within(box).findByText("“租约开始”")).toBeTruthy();
  expect(within(box).getByText("“租客已搬出”")).toBeTruthy();
  expect(within(box).getByText("“Tenancy started”")).toBeTruthy();
});
