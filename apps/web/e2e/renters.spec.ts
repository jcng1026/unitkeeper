import { type Page, expect, test } from "@playwright/test";
import { authFile } from "./env.ts";
import { field, runNames, saveAndExpectHeading } from "./helpers.ts";

/**
 * Renters end to end (US-11, CR-007, CR-008; dev guide §6.12, §6.18, §6.19): the form's checks, the masked ID and
 * showing it, the duplicate warning, editing, searching, adding one from a new tenancy and deleting; then that an
 * Agent never reaches them. The Agent test checks the Admin tests' renters, so the file runs in order.
 */
test.describe.configure({ mode: "serial" });

let run: ReturnType<typeof runNames>;
let names: { tan: string; lim: string; noId: string; popup: string; property: string };
let tanUrl = "";

test.beforeAll(() => {
  run = runNames(2);
  names = {
    tan: `Tan Ah Kow ${run.tag}`,
    lim: `Lim Mei Ling ${run.tag}`,
    noId: `Siti ${run.tag}`,
    popup: `Raj ${run.letters}`,
    property: `E2E Renters ${run.tag}`,
  };
});

const masked = (nric: string) => `******-**-${nric.slice(-4)}`;

async function fillRenter(page: Page, renter: { name: string; phone: string; id?: string }) {
  await field(page, "Full name").fill(renter.name);
  await field(page, "Phone").fill(renter.phone);
  if (renter.id) await field(page, "ID number").fill(renter.id);
}

test.describe("as an Admin", () => {
  test.use({ storageState: authFile("admin") });

  test("TC-RNT-001 add a renter: required fields, the NRIC's 12 digits, then shown masked", async ({
    page,
  }) => {
    await page.goto("/renters/new");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Enter the renter's full name")).toBeVisible();
    await expect(page.getByText("Enter a phone number, e.g. 012-345 6789")).toBeVisible();

    const nric = run.nric(0);
    await fillRenter(page, { name: names.tan, phone: run.phone(0), id: nric.replace(/-/g, "").slice(0, 11) });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Enter the 12 digits of the NRIC, e.g. 900101-14-5678")).toBeVisible();

    await field(page, "ID number").fill(nric);
    await saveAndExpectHeading(page, names.tan);
    tanUrl = new URL(page.url()).pathname;
    await expect(page.getByText(masked(nric), { exact: true })).toBeVisible();
    await expect(page.getByText(nric)).toHaveCount(0);

    await page.goto("/renters");
    await page.getByRole("searchbox", { name: "Find a renter" }).fill(names.tan);
    await expect(
      page.getByRole("link", { name: `${names.tan} ${run.phone(0)} · ${masked(nric)}` }),
    ).toBeVisible();
  });

  test("TC-RNT-004 the full ID number shows only on Show, and hides again", async ({ page }) => {
    const nric = run.nric(0);
    await page.goto(tanUrl);
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page.getByText(nric, { exact: true })).toBeVisible();
    await expect(page.getByText("Showing the full number is recorded in the audit log.")).toBeVisible();
    await page.getByRole("button", { name: "Hide" }).click();
    await expect(page.getByText(masked(nric), { exact: true })).toBeVisible();
    await expect(page.getByText(nric)).toHaveCount(0);
  });

  test("TC-RNT-002 the same phone written differently: warned, then saved anyway", async ({ page }) => {
    await page.goto("/renters/new");
    // 012-345 6789 and +60 12-345 6789 are the same number.
    await fillRenter(page, { name: names.lim, phone: `+60 ${run.phone(0).slice(1)}` });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const warning = page.getByRole("alert");
    await expect(warning).toContainText("A renter with the same details is already recorded.");
    await expect(warning.getByRole("link", { name: names.tan })).toBeVisible();
    await expect(warning).toContainText("same phone");
    await expect(page.getByRole("heading", { level: 2, name: "Add renter" })).toBeVisible();

    await page.getByRole("button", { name: "Save anyway" }).click();
    await expect(page.getByRole("heading", { level: 2, name: names.lim })).toBeVisible();
  });

  test("TC-RNT-003 edit: the ID stays unless retyped; a passport needs its number", async ({ page }) => {
    const nric = run.nric(0);
    await page.goto(tanUrl);
    await page.getByRole("link", { name: "Edit" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Edit renter" })).toBeVisible();
    await expect(field(page, "Full name")).toHaveValue(names.tan);
    await expect(field(page, "Phone")).toHaveValue(run.phone(0));
    await expect(field(page, "ID number")).toHaveValue("");
    await expect(page.getByText("Leave empty to keep the current number.")).toBeVisible();

    await field(page, "Employer").fill("Syarikat Ujian Sdn Bhd");
    await saveAndExpectHeading(page, names.tan);
    await expect(page.getByRole("definition").filter({ hasText: "Syarikat Ujian Sdn Bhd" })).toBeVisible();
    await expect(page.getByText(masked(nric), { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByLabel("ID type").selectOption({ label: "Passport" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(field(page, "ID number")).toHaveAttribute("aria-invalid", "true");
    await field(page, "ID number").fill(run.passport);
    await saveAndExpectHeading(page, names.tan);
    await expect(page.getByText(`****${run.passport.slice(-4)}`)).toBeVisible();
  });

  test("TC-RNT-001.2 a renter without an ID; giving them another renter's ID is warned", async ({ page }) => {
    await page.goto("/renters/new");
    await fillRenter(page, { name: names.noId, phone: run.phone(1) });
    await saveAndExpectHeading(page, names.noId);
    await expect(page.getByRole("button", { name: "Show" })).toHaveCount(0);
    await expect(page.getByText(/NRIC|Passport/)).toHaveCount(0);

    await page.goto("/renters");
    await page.getByRole("searchbox", { name: "Find a renter" }).fill(names.noId);
    await expect(page.getByRole("link", { name: `${names.noId} ${run.phone(1)}` })).toBeVisible();

    // Giving Siti Tan's passport number: warned, naming Tan.
    await page.getByRole("link", { name: new RegExp(names.noId) }).click();
    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByLabel("ID type").selectOption({ label: "Passport" });
    await field(page, "ID number").fill(run.passport);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("same ID");
    await expect(page.getByRole("alert").getByRole("link", { name: names.tan })).toBeVisible();
  });

  test("TC-SRCH-001.2 renters are found by part of the name, the phone without dashes and the ID's last 4", async ({
    page,
  }) => {
    await page.goto("/renters");
    const find = page.getByRole("searchbox", { name: "Find a renter" });
    const tan = page.getByRole("link", { name: new RegExp(`^${names.tan}`) });
    for (const text of [names.tan.slice(4, 14), run.phone(0).replace(/\D/g, ""), run.passport.slice(-4)]) {
      await find.fill(text);
      await expect(tan).toBeVisible();
    }
    await find.fill(`nobody-${run.tag}`);
    await expect(tan).toHaveCount(0);

    await page.goto("/search");
    await page.getByRole("searchbox", { name: "Search" }).fill(names.tan.toUpperCase());
    await expect(page.getByRole("heading", { level: 3, name: "Renters" })).toBeVisible();
    await expect(tan).toBeVisible();
  });

  test("TC-RNT-001.3 a renter added from a new tenancy, without leaving the form", async ({ page }) => {
    await page.goto("/properties/new");
    await field(page, "Property name").fill(names.property);
    await field(page, "Address").fill("2 Jalan Ujian");
    await saveAndExpectHeading(page, "Add unit");
    await field(page, "Unit number").fill("R-1");
    await saveAndExpectHeading(page, "R-1");
    await page.getByRole("link", { name: "New tenancy" }).click();

    await field(page, "Duration (months)").fill("6");
    await page.getByRole("searchbox", { name: "Find a renter" }).fill(names.popup);
    await expect(page.getByText(`No renter matches “${names.popup}”`)).toBeVisible();
    await page.getByRole("button", { name: /Add as new renter/ }).click();

    const popup = page.getByRole("dialog", { name: "Add renter" });
    await expect(popup.getByRole("textbox", { name: /^Full name/ })).toHaveValue(names.popup);
    await popup.getByRole("button", { name: "Cancel" }).click();
    await expect(popup).toHaveCount(0);
    await expect(field(page, "Duration (months)")).toHaveValue("6");

    await page.getByRole("button", { name: /Add as new renter/ }).click();
    await popup.getByRole("textbox", { name: /^Phone/ }).fill(run.phone(2));
    await popup.getByRole("button", { name: "Save", exact: true }).click();
    await expect(popup).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Renter" })).toContainText(names.popup);
    await expect(field(page, "Duration (months)")).toHaveValue("6");
  });

  test("TC-DEL-003 a renter with no tenancies is deleted: gone from the list and search", async ({
    page,
  }) => {
    await page.goto("/renters");
    await page.getByRole("searchbox", { name: "Find a renter" }).fill(names.lim);
    await page.getByRole("link", { name: new RegExp(names.lim) }).click();
    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByRole("button", { name: /^Delete renter/ }).click();
    await page.getByRole("button", { name: `Delete ${names.lim}` }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Renters" })).toBeVisible();

    await page.getByRole("searchbox", { name: "Find a renter" }).fill(names.lim);
    await expect(page.getByRole("link", { name: new RegExp(names.lim) })).toHaveCount(0);
    await page.goto("/search");
    await page.getByRole("searchbox", { name: "Search" }).fill(names.lim);
    await expect(page.getByText(`Nothing matches “${names.lim}”.`)).toBeVisible();
  });
});

test.describe("as an Agent", () => {
  test.use({ storageState: authFile("agent") });

  test("TC-ACL-006 no renters anywhere: not in the menu, not at /renters, not in search", async ({
    page,
  }) => {
    expect(tanUrl, "Run the whole file: this test looks for the Admin tests' renters").not.toBe("");
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Renters" })).toHaveCount(0);
    await page.goto("/more");
    await expect(page.getByRole("link", { name: "Renters" })).toHaveCount(0);

    for (const adminPage of ["/renters", "/renters/new", tanUrl]) {
      await page.goto(adminPage);
      await expect(page.getByRole("heading", { name: "Hello, E2E Agent" })).toBeVisible();
    }

    await page.goto("/search");
    await page.getByRole("searchbox", { name: "Search" }).fill(names.tan);
    await expect(page.getByText(`Nothing matches “${names.tan}”.`)).toBeVisible();
  });
});
