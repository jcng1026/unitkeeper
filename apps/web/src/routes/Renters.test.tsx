import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// US-11 Record a renter (FR-RNT-001 to -004), in the web app. Validation, masking and permissions are the
// server's (tested there); these tests check the screens use them properly.

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const ALI = "01a00000-0000-7000-8000-0000000000a1";
const OTHER = "01a00000-0000-7000-8000-0000000000a2";
const meAs = (role: "admin" | "agent") => () => ({
  status: 200,
  json: {
    user: { id: "u1", email: "wong@example.com", displayName: "Wong", role, language: "en" },
    csrfToken: "csrf",
  },
});
const ali = {
  id: ALI,
  fullName: "Ali bin Abu",
  idType: "nric",
  idMasked: "******-**-5678",
  phone: "012-3456789",
  email: null,
  nationality: "Malaysian",
  emergencyName: null,
  emergencyPhone: null,
  employer: null,
  notes: null,
  createdAt: "2027-03-01T00:00:00Z",
  updatedAt: "2027-03-01T00:00:00Z",
};
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test("TC-RNT-001.3 an Admin adds a renter, then sees their page with the ID masked", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "POST /renters": () => ({ status: 201, json: { renter: ali } }),
    [`GET /renters/${ALI}`]: () => ({ status: 200, json: { renter: ali } }),
  });
  renderAt("/renters/new");
  await screen.findByLabelText("Full name");
  type("Full name", "Ali bin Abu");
  type(/^ID number/, "900101-14-5678");
  type("Phone", "012-3456789");
  type(/Nationality/, "Malaysian");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByRole("heading", { name: "Ali bin Abu" })).toBeTruthy();
  expect(screen.getByText("******-**-5678")).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /renters")?.body).toMatchObject({
    fullName: "Ali bin Abu",
    idType: "nric",
    idNumber: "900101-14-5678",
    phone: "012-3456789",
    nationality: "Malaysian",
  });
});

test("TC-RNT-001.6 CR-007 a renter can be saved without an ID; their page shows no ID at all", async () => {
  const siti = { ...ali, fullName: "Siti", idType: null, idMasked: null };
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "POST /renters": () => ({ status: 201, json: { renter: siti } }),
    [`GET /renters/${ALI}`]: () => ({ status: 200, json: { renter: siti } }),
    [`GET /tenancies?renterId=${ALI}`]: () => ({ status: 200, json: { tenancies: [] } }),
  });
  renderAt("/renters/new");
  expect(await screen.findByText("ID number")).toBeTruthy();
  expect(screen.getByLabelText(/^ID number · optional/)).toBeTruthy();
  type("Full name", "Siti");
  type("Phone", "012-3456789");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByRole("heading", { name: "Siti" })).toBeTruthy();
  expect(calls.find((c) => c.route === "POST /renters")?.body).toMatchObject({
    fullName: "Siti",
    idNumber: "",
  });
  // No ID: no type, no masked number, no "Show", and no "—" in its place (other empty fields keep theirs).
  expect(screen.queryByRole("button", { name: /Show/ })).toBeNull();
  expect(screen.queryByText("NRIC")).toBeNull();
  expect(document.querySelector(".id-row")).toBeNull();
});

test("TC-RNT-002.3 an 11-digit NRIC is marked at its field and nothing is sent", async () => {
  const calls = fakeApi({ "GET /me": meAs("admin") });
  renderAt("/renters/new");
  await screen.findByLabelText("Full name");
  type("Full name", "Ali bin Abu");
  type(/^ID number/, "90010114567");
  type("Phone", "012-3456789");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Enter the 12 digits of the NRIC, e.g. 900101-14-5678")).toBeTruthy();
  expect(calls.some((c) => c.route === "POST /renters")).toBe(false);
});

test("TC-RNT-003.2 the same phone: a warning naming the existing renter, a link to it, and 'Save anyway'", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "POST /renters": (body) =>
      (body as { allowDuplicate?: boolean }).allowDuplicate
        ? { status: 201, json: { renter: { ...ali, id: OTHER, fullName: "Ali Abu" } } }
        : {
            status: 409,
            json: {
              error: {
                code: "POSSIBLE_DUPLICATE",
                details: {
                  matches: [
                    { id: ALI, fullName: "Ali bin Abu", idMasked: "******-**-5678", matchedOn: ["phone"] },
                  ],
                },
              },
            },
          },
    [`GET /renters/${OTHER}`]: () => ({
      status: 200,
      json: { renter: { ...ali, id: OTHER, fullName: "Ali Abu" } },
    }),
  });
  renderAt("/renters/new");
  await screen.findByLabelText("Full name");
  type("Full name", "Ali Abu");
  type(/^ID number/, "900202-14-1111");
  type("Phone", "+60 12-345 6789");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  const warning = await screen.findByRole("alert");
  expect(within(warning).getByRole("link", { name: "Ali bin Abu" }).getAttribute("href")).toBe(
    `/renters/${ALI}`,
  );
  expect(within(warning).getByText(/same phone/)).toBeTruthy();

  fireEvent.click(within(warning).getByRole("button", { name: "Save anyway" }));
  expect(await screen.findByRole("heading", { name: "Ali Abu" })).toBeTruthy();
  expect(
    calls
      .filter((c) => c.route === "POST /renters")
      .map((c) => (c.body as { allowDuplicate?: boolean }).allowDuplicate),
  ).toEqual([undefined, true]);
});

test("TC-RNT-004.2 'Show' fetches the full number only when tapped; 'Hide' masks it again", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    [`GET /renters/${ALI}`]: () => ({ status: 200, json: { renter: ali } }),
    [`POST /renters/${ALI}/reveal-id`]: () => ({ status: 200, json: { idNumber: "900101-14-5678" } }),
  });
  renderAt(`/renters/${ALI}`);
  expect(await screen.findByText("******-**-5678")).toBeTruthy();
  expect(calls.some((c) => c.route.endsWith("/reveal-id"))).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: "Show" }));
  expect(await screen.findByText("900101-14-5678")).toBeTruthy();
  expect(screen.getByText("Showing the full number is recorded in the audit log.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Hide" }));
  expect(screen.getByText("******-**-5678")).toBeTruthy();
});

test("editing: the ID box starts empty (keep the number) and the rest is filled in", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    [`GET /renters/${ALI}`]: () => ({ status: 200, json: { renter: ali } }),
    [`PATCH /renters/${ALI}`]: () => ({ status: 200, json: { renter: { ...ali, employer: "Maybank" } } }),
  });
  renderAt(`/renters/${ALI}/edit`);
  const id = (await screen.findByLabelText(/ID number/)) as HTMLInputElement;
  expect(id.value).toBe("");
  expect(id.placeholder).toBe("******-**-5678");
  expect(screen.getByText("Leave empty to keep the current number.")).toBeTruthy();
  expect((screen.getByLabelText("Full name") as HTMLInputElement).value).toBe("Ali bin Abu");

  type(/Employer/, "Maybank");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("heading", { name: "Ali bin Abu" });
  expect(calls.find((c) => c.route === `PATCH /renters/${ALI}`)?.body).toMatchObject({
    idNumber: "",
    employer: "Maybank",
  });
});

test("the list narrows as you type", async () => {
  const calls = fakeApi({
    "GET /me": meAs("admin"),
    "GET /renters": () => ({ status: 200, json: { renters: [ali] } }),
    "GET /renters?q=5678": () => ({ status: 200, json: { renters: [ali] } }),
  });
  renderAt("/renters");
  expect(await screen.findByText("Ali bin Abu")).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText("Name, phone or last 4 of the ID"), {
    target: { value: "5678" },
  });
  await screen.findByText("Ali bin Abu");
  expect(await screen.findByText("******-**-5678")).toBeTruthy();
  await new Promise((r) => setTimeout(r, 350));
  expect(calls.some((c) => c.route === "GET /renters?q=5678")).toBe(true);
});

test("an Admin's search shows renters in their own group", async () => {
  fakeApi({
    "GET /me": meAs("admin"),
    "GET /search?q=Ali": () => ({ status: 200, json: { units: [], renters: [ali] } }),
  });
  renderAt("/search?q=Ali");
  const renters = (await screen.findByRole("heading", { name: "Renters" })).closest("section") as HTMLElement;
  expect(
    within(renters)
      .getByRole("link", { name: /Ali bin Abu/ })
      .getAttribute("href"),
  ).toBe(`/renters/${ALI}`);
});

test("CR-006 an Agent has no Renters anywhere, and renter addresses send them Home", async () => {
  fakeApi({ "GET /me": meAs("agent") });
  renderAt(`/renters/${ALI}`);
  expect(await screen.findByRole("heading", { name: /Hello, Wong/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Renters" })).toBeNull();
});
