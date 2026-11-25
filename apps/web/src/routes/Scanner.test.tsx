import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import i18n from "../i18n.ts";
import type { Corners } from "../scanner/geometry.ts";
import type { PageFilter, ScanPage } from "../scanner/pages.ts";
import { landscapeJpeg, portraitJpeg } from "../scanner/fixtures.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-17 Scan an agreement (CR-001, FR-DOC-004 to -010) on the scanner screen. Finding and straightening pages
// with OpenCV is tested in scanner/scanner.test.ts; here it stands in, so these tests check the steps, the page
// list and what is uploaded. The PDF is made for real (pdf-lib).

const makePage = vi.hoisted(() =>
  vi.fn(
    async (
      _cv: unknown,
      id: string,
      photo: Blob,
      options: { corners?: Corners; filter: PageFilter },
    ): Promise<ScanPage> => {
      const name = (photo as File).name ?? "photo";
      // A photo called "white…" is white paper on a white table: no edges found.
      const detected = !!options.corners || !name.startsWith("white");
      const corners: Corners = options.corners ?? [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 140 },
        { x: 0, y: 140 },
      ];
      const result = new Blob([name.startsWith("wide") ? landscapeJpeg() : portraitJpeg()], {
        type: "image/jpeg",
      });
      return {
        id,
        photo,
        width: 100,
        height: 140,
        corners,
        detected,
        filter: options.filter,
        result,
        url: `blob:${name}:${options.filter}`,
      };
    },
  ),
);
vi.mock("../scanner/process.ts", () => ({ makePage, toJpeg: vi.fn(), PHOTO_PX: 2560 }));
vi.mock("../scanner/cv.ts", () => ({ loadCv: vi.fn(async () => ({ cv: {} })) }));

const TEN = "01a00000-0000-7000-8000-0000000000d3";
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
const UPLOAD = `POST /tenancies/${TEN}/agreements?source=scan&pageCount=`;
const routes = (extra: Record<string, (body: unknown) => object> = {}) => ({
  "GET /me": () => ({
    status: 200,
    json: {
      user: { id: "u1", email: "w@example.com", displayName: "Wong", role: "admin", language: "en" },
      csrfToken: "csrf",
    },
  }),
  [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
  [`GET /tenancies/${TEN}/agreements`]: () => ({ status: 200, json: { agreements: [] } }),
  [`GET /tenancies/${TEN}/photo-sets`]: () => ({ status: 200, json: { moveIn: [], moveOut: [], max: 60 } }),
  ...extra,
});
const photo = (name: string) => new File(["\xff\xd8\xff"], name, { type: "image/jpeg" });
const choose = async (names: string[]) => {
  const input = (await screen.findAllByLabelText("Choose photos")).at(-1)!;
  fireEvent.change(input, { target: { files: names.map(photo) } });
};
/** The pages in the list, by the photo each was made from. */
// Thumbnails have alt="" (the button names the page), so they're read as elements, not by role.
const thumbs = () =>
  [...screen.getByRole("list").querySelectorAll("img")].map((img) => img.getAttribute("src")!);
const order = () => thumbs().map((src) => src.split(":")[1]);

beforeEach(async () => {
  await i18n.changeLanguage("en");
  makePage.mockClear();
  // jsdom has no object URLs (the corner editor shows the photo through one).
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test("TC-DOC-010 without a camera, 3 chosen photos are straightened, then Finish uploads one A4 PDF as a scan", async () => {
  let sent: Blob | undefined;
  const calls = fakeApi(
    routes({
      [`${UPLOAD}3`]: (body) => {
        sent = body as Blob;
        return { status: 201, json: { agreement: {} } };
      },
    }),
  );
  renderAt(`/tenancies/${TEN}/scan`);
  expect(await screen.findByText(/Choose a photo of each page/)).toBeTruthy();
  await choose(["p1.jpg", "wide.jpg", "p3.jpg"]);
  await waitFor(() => expect(order()).toEqual(["p1.jpg", "wide.jpg", "p3.jpg"]));
  expect(makePage.mock.calls.map((c) => c[3].filter)).toEqual(["document", "document", "document"]);

  fireEvent.click(screen.getByRole("button", { name: "Finish: 3 pages" }));
  // Back on the tenancy page once uploaded.
  expect(await screen.findByRole("heading", { name: "Ali bin Abu" })).toBeTruthy();
  expect(calls.find((c) => c.route.startsWith(UPLOAD))?.headers["content-type"]).toBe("application/pdf");
  const pdf = await PDFDocument.load(new Uint8Array(await sent!.arrayBuffer()));
  expect(pdf.getPages().map((p) => p.getWidth() > p.getHeight())).toEqual([false, true, false]);
});

test("TC-DOC-007 page 4 moved to position 1, then page 3 deleted: 3 pages in the new order", async () => {
  fakeApi(routes());
  renderAt(`/tenancies/${TEN}/scan`);
  await choose(["a.jpg", "b.jpg", "c.jpg", "d.jpg"]);
  await waitFor(() => expect(order()).toEqual(["a.jpg", "b.jpg", "c.jpg", "d.jpg"]));
  // The grip moves a page by dragging, or with the arrow keys.
  const grip = () => screen.getByRole("button", { name: "Drag to move page 4" });
  fireEvent.keyDown(grip(), { key: "ArrowLeft" });
  fireEvent.keyDown(screen.getByRole("button", { name: "Drag to move page 3" }), { key: "ArrowLeft" });
  fireEvent.keyDown(screen.getByRole("button", { name: "Drag to move page 2" }), { key: "ArrowLeft" });
  expect(order()).toEqual(["d.jpg", "a.jpg", "b.jpg", "c.jpg"]);

  // Page 3 as it was ("c"), now 4th.
  fireEvent.click(screen.getByRole("button", { name: /Page 4$/ }));
  expect(await screen.findByRole("heading", { name: "Page 4 of 4" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Delete page" }));
  expect(order()).toEqual(["d.jpg", "a.jpg", "b.jpg"]);
  expect(screen.getByRole("button", { name: "Finish: 3 pages" })).toBeTruthy();
});

test("TC-DOC-008 switching page 2 to Original colour redoes only page 2", async () => {
  fakeApi(routes());
  renderAt(`/tenancies/${TEN}/scan`);
  await choose(["a.jpg", "b.jpg"]);
  fireEvent.click(await screen.findByRole("button", { name: /Page 2$/ }));
  fireEvent.click(await screen.findByRole("radio", { name: "Original colour" }));
  await waitFor(() =>
    expect(screen.getByRole("radio", { name: "Original colour" })).toHaveProperty("checked", true),
  );
  const redone = makePage.mock.calls.slice(2);
  expect(redone).toHaveLength(1);
  expect(redone[0]![1]).toBe(makePage.mock.calls[1]![1]); // the same page, kept in its place
  expect(redone[0]![3].filter).toBe("colour");
  fireEvent.click(screen.getByRole("button", { name: "All pages (2)" }));
  expect(thumbs()).toEqual(["blob:a.jpg:document", "blob:b.jpg:colour"]);
});

test("TC-DOC-006 edges not found: the page says so; dragged corners are applied and the page redone with them", async () => {
  fakeApi(routes());
  renderAt(`/tenancies/${TEN}/scan`);
  await choose(["white-on-white.jpg"]);
  // One photo: shown straight away.
  expect(await screen.findByText(/edges weren't found/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Adjust corners" }));
  const topLeft = await screen.findByRole("button", { name: "Top-left corner" });
  fireEvent.keyDown(topLeft, { key: "ArrowRight" });
  fireEvent.keyDown(topLeft, { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() => expect(makePage).toHaveBeenCalledTimes(2));
  const [tl, tr] = makePage.mock.calls[1]![3].corners!;
  expect(tl.x).toBeGreaterThan(0);
  expect(tl.y).toBeGreaterThan(0);
  expect(tr).toEqual({ x: 100, y: 0 });
  await waitFor(() => expect(screen.queryByText(/edges weren't found/)).toBeNull());
});

test("TC-DOC-007.4 a retake replaces the page in the same position", async () => {
  fakeApi(routes());
  renderAt(`/tenancies/${TEN}/scan`);
  await choose(["a.jpg", "blurry.jpg", "c.jpg"]);
  fireEvent.click(await screen.findByRole("button", { name: /Page 2$/ }));
  // Without a camera, Retake chooses another photo.
  fireEvent.change(await screen.findByLabelText("Retake"), { target: { files: [photo("sharp.jpg")] } });
  await waitFor(() => expect(makePage).toHaveBeenCalledTimes(4));
  fireEvent.click(await screen.findByRole("button", { name: "All pages (3)" }));
  expect(order()).toEqual(["a.jpg", "sharp.jpg", "c.jpg"]);
});

test("TC-DOC-009.3 a failed upload keeps the pages: Finish again retries without scanning again", async () => {
  let tries = 0;
  fakeApi(
    routes({
      [`${UPLOAD}1`]: () =>
        ++tries === 1
          ? { status: 500, json: { error: { code: "INTERNAL" } } }
          : { status: 201, json: { agreement: {} } },
    }),
  );
  renderAt(`/tenancies/${TEN}/scan`);
  await choose(["a.jpg"]);
  fireEvent.click(await screen.findByRole("button", { name: "All pages (1)" }));
  fireEvent.click(screen.getByRole("button", { name: "Finish: 1 page" }));
  expect(await screen.findByText(/went wrong/i)).toBeTruthy();
  expect(order()).toEqual(["a.jpg"]);
  fireEvent.click(screen.getByRole("button", { name: "Finish: 1 page" }));
  expect(await screen.findByRole("heading", { name: "Ali bin Abu" })).toBeTruthy();
  expect(makePage).toHaveBeenCalledTimes(1);
});

test("TC-DOC-004 the camera opens first where there is one; a refused camera is explained, photos still work", async () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: {
      getUserMedia: vi.fn(async () => Promise.reject(new DOMException("no", "NotAllowedError"))),
    },
  });
  fakeApi(routes());
  renderAt(`/tenancies/${TEN}/scan`);
  const camera = await screen.findByRole("dialog", { name: "Scan agreement" });
  expect(await within(camera).findByText(/camera isn't allowed/)).toBeTruthy();
  // Focus starts inside the full-screen camera, not on the page it covers.
  expect(document.activeElement).toBe(within(camera).getByRole("button", { name: "Close" }));
  expect(within(camera).getByRole("button", { name: "Take photo of page" })).toHaveProperty("disabled", true);
  // Escape closes it, like Close.
  fireEvent.keyDown(document, { key: "Escape" });
  expect(await screen.findByRole("button", { name: "Open camera" })).toBeTruthy();
});
