import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-16 Upload an agreement PDF (FR-DOC-001 to -003), on the tenancy page. Content checks, versions, permissions
// and auditing are the server's (tested there); these tests check what the page sends and shows.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const TEN = "01a00000-0000-7000-8000-0000000000d1";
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
const version = (n: number, extra: object = {}) => ({
  id: `a${n}`,
  version: n,
  fileId: `f${n}`,
  source: "upload",
  pageCount: null,
  sizeBytes: 1_468_006,
  uploadedBy: "Wong",
  createdAt: "2027-01-10T02:00:00Z",
  ...extra,
});
const section = async () =>
  (await screen.findByRole("heading", { name: "Agreement" })).closest("section") as HTMLElement;
const choose = (input: HTMLElement, file: File) => fireEvent.change(input, { target: { files: [file] } });

test("TC-DOC-001.2 upload: the PDF itself is sent, then it is listed as the current version, with Open", async () => {
  let saved: object[] = [];
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
    [`GET /tenancies/${TEN}/agreements`]: () => ({ status: 200, json: { agreements: saved } }),
    [`POST /tenancies/${TEN}/agreements?source=upload`]: () => {
      saved = [version(1)];
      return { status: 201, json: { agreement: version(1) } };
    },
  });
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  expect(await within(box).findByText(/^No agreement yet/)).toBeTruthy();
  const pdf = new File(["%PDF-1.4 signed"], "agreement.pdf", { type: "application/pdf" });
  choose(within(box).getByLabelText("Upload PDF"), pdf);

  const open = await within(box).findByRole("link", { name: "Download version 1" });
  // Downloaded through the API (permission check, audit).
  expect(open.getAttribute("href")).toBe("/api/v1/files/f1");
  expect(open.hasAttribute("download")).toBe(true);
  expect(within(box).getByText("Version 1")).toBeTruthy();
  expect(within(box).getByText("1.4 MB")).toBeTruthy();
  const sent = calls.find((c) => c.route.startsWith("POST"));
  expect(sent?.body).toBeInstanceOf(Blob);
  expect((sent?.body as Blob).type).toBe("application/pdf");
  expect(sent?.headers["content-type"]).toBe("application/pdf");
  expect(sent?.headers["x-csrf-token"]).toBe("csrf");
  // Once there is one, the action says what it does next.
  expect(within(box).getByLabelText("Upload new version")).toBeTruthy();
});

test("TC-DOC-001.3 earlier versions stay listed and can be opened; a scanned one says so", async () => {
  fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
    [`GET /tenancies/${TEN}/agreements`]: () => ({
      status: 200,
      json: { agreements: [version(2, { source: "scan", pageCount: 3 }), version(1)] },
    }),
  });
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  expect(await within(box).findByRole("link", { name: "Download version 2" })).toBeTruthy();
  expect(within(box).getByRole("link", { name: "Download version 1" }).getAttribute("href")).toBe(
    "/api/v1/files/f1",
  );
  expect(within(box).getByText("Scanned")).toBeTruthy();
  expect(within(box).getAllByText(/current/)).toHaveLength(1);
});

test("TC-DOC-002.2 a refused file is explained; one over 20 MB isn't even sent", async () => {
  const calls = fakeApi({
    "GET /me": admin,
    [`GET /tenancies/${TEN}`]: () => ({ status: 200, json: { tenancy } }),
    [`GET /tenancies/${TEN}/agreements`]: () => ({ status: 200, json: { agreements: [] } }),
    [`POST /tenancies/${TEN}/agreements?source=upload`]: () => ({
      status: 400,
      json: { error: { code: "FILE_NOT_PDF" } },
    }),
  });
  renderAt(`/tenancies/${TEN}`);
  const box = await section();
  const input = within(box).getByLabelText("Upload PDF");
  choose(input, new File(["\x89PNG"], "photo.pdf", { type: "application/pdf" }));
  expect(await within(box).findByText("This file isn't a PDF. Choose the agreement as a PDF.")).toBeTruthy();

  const huge = new File(["%PDF"], "big.pdf", { type: "application/pdf" });
  Object.defineProperty(huge, "size", { value: 21 * 1024 * 1024 });
  choose(input, huge);
  expect(await within(box).findByText("This file is over 20 MB.")).toBeTruthy();
  expect(calls.filter((c) => c.route.startsWith("POST"))).toHaveLength(1);
});
