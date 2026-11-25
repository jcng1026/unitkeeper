import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-18 Condition photos (FR-DOC-011/012, NFR-CMP-002), on the tenancy page. Re-encoding, GPS removal, the
// limit and permissions are the server's (tested there); these tests check what the page sends and shows.

// heic2any needs a real browser; here it stands in for "turned into a JPEG".
const heic2any = vi.hoisted(() => vi.fn(async () => new Blob(["jpeg from heic"], { type: "image/jpeg" })));
vi.mock("heic2any", () => ({ default: heic2any }));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  heic2any.mockClear();
});

const TEN = "01a00000-0000-7000-8000-0000000000d2";
const admin = () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "w@example.com", displayName: "Wong", role: "admin", language: "en" },
    csrfToken: "csrf",
  },
});
const tenancy = {
  id: TEN,
  unitId: "u-1",
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  renterId: "r-1",
  renterName: "Ali bin Abu",
  renterIdMasked: null,
  startDate: "2099-01-15",
  endDate: "2100-01-14",
  durationMonths: 12,
  monthlyRentSen: 180000,
  moveOutDate: null,
  status: "upcoming",
  occupantsNote: null,
  notes: null,
  paidUpTo: null,
  renewedFromId: null,
  renewedById: null,
  amendments: [],
  deposits: [],
  createdAt: "2027-01-01T00:00:00Z",
  periods: [],
};
const photo = (id: string, caption: string | null = null) => ({
  id,
  fileId: `f-${id}`,
  caption,
  width: 2048,
  height: 1536,
  createdAt: "2027-01-10T02:00:00Z",
});
const routes = (sets: () => object, extra: Record<string, (body: unknown) => object> = {}) => ({
  "GET /me": admin,
  [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
  [`GET /tenancies/${TEN}/agreements`]: () => ({ status: 200, json: { agreements: [] } }),
  [`GET /tenancies/${TEN}/photo-sets`]: () => ({ status: 200, json: { max: 60, ...sets() } }),
  ...extra,
});
const section = async () =>
  (await screen.findByRole("heading", { name: "Condition photos" })).closest("section") as HTMLElement;
const choose = (input: HTMLElement, files: File[]) => fireEvent.change(input, { target: { files } });
const jpeg = (name = "IMG_0001.jpg") => new File(["\xff\xd8\xff jpeg"], name, { type: "image/jpeg" });

test("TC-DOC-011.5 BR-10 no photos: both sets say they are optional, nothing is asked for", async () => {
  fakeApi(routes(() => ({ moveIn: [], moveOut: [] })));
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  expect(await within(box).findAllByText("Optional. None yet.")).toHaveLength(2);
  expect(within(box).getByLabelText("Add Move-in photos")).toBeTruthy();
  expect(within(box).getByLabelText("Add Move-out photos")).toBeTruthy();
  // Comparing needs both sets.
  expect(within(box).queryByRole("button", { name: "Compare by caption" })).toBeNull();
});

test("TC-CMP-002.2 an iPhone HEIC is turned into JPEG on the phone, then each photo is sent on its own", async () => {
  let moveIn: object[] = [];
  const calls = fakeApi(
    routes(() => ({ moveIn, moveOut: [] }), {
      [`POST /tenancies/${TEN}/photo-sets/move-in/photos`]: () => {
        moveIn = [...moveIn, photo(`p${moveIn.length + 1}`)];
        return { status: 201, json: { photo: photo(`p${moveIn.length}`) } };
      },
    }),
  );
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  const heic = new File(["ftypheic"], "IMG_0002.HEIC", { type: "" }); // Windows gives HEIC no type
  choose(await within(box).findByLabelText("Add Move-in photos"), [jpeg(), heic]);

  expect(await within(box).findByRole("button", { name: "Move-in photo 2" })).toBeTruthy();
  expect(heic2any).toHaveBeenCalledTimes(1);
  const sent = calls.filter((c) => c.route.startsWith("POST"));
  expect(sent).toHaveLength(2);
  expect(sent.map((c) => c.headers["content-type"])).toEqual(["image/jpeg", "image/jpeg"]);
  expect(await (sent[1]!.body as Blob).text()).toBe("jpeg from heic");
  expect(within(box).getByText(/2 of 60/)).toBeTruthy();
});

test("TC-DOC-011.6 a set is full at 60: only what fits is sent, the rest is explained; a full set offers no Add", async () => {
  let moveIn = Array.from({ length: 59 }, (_, i) => photo(`p${i}`));
  const calls = fakeApi(
    routes(() => ({ moveIn, moveOut: Array.from({ length: 60 }, (_, i) => photo(`o${i}`)) }), {
      [`POST /tenancies/${TEN}/photo-sets/move-in/photos`]: () => {
        moveIn = [...moveIn, photo("p59")];
        return { status: 201, json: { photo: photo("p59") } };
      },
    }),
  );
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  expect(within(box).queryByLabelText("Add Move-out photos")).toBeNull();
  choose(await within(box).findByLabelText("Add Move-in photos"), [
    jpeg("a.jpg"),
    jpeg("b.jpg"),
    jpeg("c.jpg"),
  ]);
  expect(await within(box).findByText("2 photos weren't added: a set holds 60.")).toBeTruthy();
  expect(calls.filter((c) => c.route.startsWith("POST"))).toHaveLength(1);
  await waitFor(() => expect(within(box).queryByLabelText("Add Move-in photos")).toBeNull());
});

test("TC-DOC-011.7 move-in and move-out side by side by caption; photos without a caption last", async () => {
  fakeApi(
    routes(() => ({
      moveIn: [photo("i1", "Kitchen"), photo("i2", "Bedroom 1"), photo("i3")],
      moveOut: [photo("o1", "kitchen"), photo("o2")],
    })),
  );
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  fireEvent.click(await within(box).findByRole("button", { name: "Compare by caption" }));
  const rows = within(box).getAllByRole("heading", { level: 4 });
  expect(rows.map((h) => h.textContent)).toEqual(["Kitchen", "Bedroom 1", "No caption"]);
  const kitchen = rows[0]!.closest(".compare-row") as HTMLElement;
  // "kitchen" and "Kitchen" are the same room.
  expect(within(kitchen).getByRole("button", { name: "Move-in: Kitchen" })).toBeTruthy();
  expect(within(kitchen).getByRole("button", { name: "Move-out: kitchen" })).toBeTruthy();
  const bedroom = rows[1]!.closest(".compare-row") as HTMLElement;
  expect(within(bedroom).getByText("No photo")).toBeTruthy();
  fireEvent.click(within(box).getByRole("button", { name: "Show sets" }));
  expect(within(box).getByRole("button", { name: "Kitchen" })).toBeTruthy();
});

test("TC-DOC-011.8 a photo opens large; its caption is saved trimmed; Remove asks once more, then deletes", async () => {
  let moveIn = [photo("p1")];
  const calls = fakeApi(
    routes(() => ({ moveIn, moveOut: [] }), {
      "PATCH /photos/p1": (body) => {
        moveIn = [photo("p1", (body as { caption: string }).caption)];
        return { status: 200, json: { photo: moveIn[0] } };
      },
      "DELETE /photos/p1": () => {
        moveIn = [];
        return { status: 204 };
      },
    }),
  );
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  fireEvent.click(await within(box).findByRole("button", { name: "Move-in photo 1" }));
  const viewer = await screen.findByRole("dialog", { name: "Move-in photo 1" });
  expect(within(viewer).getByRole("img").getAttribute("src")).toBe("/api/v1/files/f-p1");

  fireEvent.change(within(viewer).getByLabelText(/Caption/), { target: { value: "  Kitchen  " } });
  fireEvent.click(within(viewer).getByRole("button", { name: "Save" }));
  expect(await within(box).findByRole("button", { name: "Kitchen" })).toBeTruthy();
  expect(calls.find((c) => c.route === "PATCH /photos/p1")?.body).toEqual({ caption: "Kitchen" });

  fireEvent.click(within(viewer).getByRole("button", { name: /Remove photo/ }));
  fireEvent.click(within(viewer).getAllByRole("button", { name: "Remove photo" }).at(-1)!);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await within(box).findAllByText("Optional. None yet.")).toHaveLength(2);
  expect(calls.some((c) => c.route === "DELETE /photos/p1")).toBe(true);
});

test("TC-DOC-011.9 WCAG 2.4.3 the viewer takes focus, keeps Tab inside, and Escape returns to the thumbnail", async () => {
  fakeApi(routes(() => ({ moveIn: [photo("p1")], moveOut: [] })));
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  const thumb = await within(box).findByRole("button", { name: "Move-in photo 1" });
  thumb.focus();
  fireEvent.click(thumb);
  const viewer = await screen.findByRole("dialog", { name: "Move-in photo 1" });
  const close = within(viewer).getByRole("button", { name: "Close" });
  expect(document.activeElement).toBe(close);
  // Shift+Tab from the first control goes round to the last one, not out to the page behind.
  fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
  expect(viewer.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).not.toBe(close);
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(thumb);
});
