import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-19 Unit photos for viewings (FR-DOC-013, FR-ACL-002, CR-006) on the unit page. Which units an Agent may
// see, and that they can't change photos, is the server's (tested there); these check what each role is offered.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const UNIT = "01a00000-0000-7000-8000-0000000000c9";
const me = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: {
      id: "u1",
      email: "x@example.com",
      displayName: role === "admin" ? "Wong" : "Tan",
      role,
      language: "en",
    },
    csrfToken: "csrf",
  },
});
const unit = {
  id: UNIT,
  propertyId: "p1",
  propertyName: "Residensi Aman",
  unitNumber: "C-3-1",
  floor: null,
  type: null,
  bedrooms: 3,
  bathrooms: 2,
  builtUpSqft: null,
  furnishing: null,
  askingRentSen: 180000,
  notes: null,
  status: "vacant",
  statusChangedAt: "2027-03-01T00:00:00Z",
  statusOptions: [],
};
const photo = (id: string, caption: string | null = null) => ({
  id,
  fileId: `f-${id}`,
  caption,
  width: 2048,
  height: 1536,
  createdAt: "2027-03-02T02:00:00Z",
});
const routes = (
  role: "admin" | "agent",
  photos: () => object[],
  extra: Record<string, () => object> = {},
) => ({
  "GET /me": me(role),
  [`GET /units/${UNIT}`]: () => ({ status: 200, json: { unit } }),
  [`GET /units/${UNIT}/photos`]: () => ({ status: 200, json: { photos: photos(), max: 60 } }),
  [`GET /tenancies?unitId=${UNIT}`]: () => ({ status: 200, json: { tenancies: [] } }),
  [`GET /units/${UNIT}/status-history`]: () => ({ status: 200, json: { history: [] } }),
  ...extra,
});
const section = async () =>
  (await screen.findByRole("heading", { name: "Unit photos" })).closest("section") as HTMLElement;

test("TC-DOC-013.3 an Admin adds unit photos from the unit page, then opens one to caption it", async () => {
  let photos: object[] = [];
  const calls = fakeApi(
    routes("admin", () => photos, {
      [`POST /units/${UNIT}/photos`]: () => {
        photos = [photo("p1")];
        return { status: 201, json: { photo: photo("p1") } };
      },
      "PATCH /photos/p1": () => {
        photos = [photo("p1", "Living room")];
        return { status: 200, json: { photo: photo("p1", "Living room") } };
      },
    }),
  );
  renderAt(`/units/${UNIT}`);
  const box = await section();
  expect(await within(box).findByText(/None yet/)).toBeTruthy();
  const file = new File(["\xff\xd8\xff"], "living.jpg", { type: "image/jpeg" });
  fireEvent.change(within(box).getByLabelText("Add photos"), { target: { files: [file] } });
  fireEvent.click(await within(box).findByRole("button", { name: "Unit photo 1" }));
  expect(calls.find((c) => c.route === `POST /units/${UNIT}/photos`)?.headers["content-type"]).toBe(
    "image/jpeg",
  );

  const viewer = await screen.findByRole("dialog", { name: "Unit photo 1" });
  fireEvent.change(within(viewer).getByLabelText(/Caption/), { target: { value: "Living room" } });
  fireEvent.click(within(viewer).getByRole("button", { name: "Save" }));
  expect(await within(box).findByRole("button", { name: "Living room" })).toBeTruthy();
  expect(within(viewer).getByRole("button", { name: /Remove photo/ })).toBeTruthy();
});

test("TC-ACL-002.9 CR-006 an Agent sees an available unit's photos read-only: no Add, no caption, no Remove", async () => {
  const calls = fakeApi(routes("agent", () => [photo("p1", "Kitchen"), photo("p2")]));
  renderAt(`/units/${UNIT}`);
  const box = await section();
  expect(await within(box).findByRole("button", { name: "Kitchen" })).toBeTruthy();
  expect(within(box).getByRole("button", { name: "Unit photo 2" })).toBeTruthy();
  expect(within(box).queryByLabelText("Add photos")).toBeNull();
  expect(within(box).queryByText(/of 60/)).toBeNull();

  fireEvent.click(within(box).getByRole("button", { name: "Kitchen" }));
  const viewer = await screen.findByRole("dialog", { name: "Unit photo 1" });
  expect(within(viewer).getByRole("img").getAttribute("src")).toBe("/api/v1/files/f-p1");
  expect(within(viewer).getByText("Kitchen")).toBeTruthy();
  expect(within(viewer).queryByLabelText(/Caption/)).toBeNull();
  expect(within(viewer).queryByRole("button", { name: /Remove photo/ })).toBeNull();
  // An Agent's unit page never asks for tenancies or condition photos.
  expect(calls.some((c) => c.route.includes("tenanc") || c.route.includes("photo-sets"))).toBe(false);
});

test("TC-ACL-002.10 an Agent sees no photo section when the unit has none", async () => {
  fakeApi(routes("agent", () => []));
  renderAt(`/units/${UNIT}`);
  expect(await screen.findByRole("heading", { name: "C-3-1" })).toBeTruthy();
  await waitFor(() => expect(screen.queryByText(/Loading/)).toBeNull());
  expect(screen.queryByRole("heading", { name: "Unit photos" })).toBeNull();
});
