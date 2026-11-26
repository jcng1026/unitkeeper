import { type Page, expect, test } from "@playwright/test";
import { authFile } from "./env.ts";
import { runNames } from "./helpers.ts";

/**
 * The main workflow end to end, on a phone and a desktop, against the real API and database: an Admin adds a
 * renter, a property with two units, a tenancy starting today and its first month's rent; then the Agent sees only
 * what Agents may (US-07, CR-006). Each project uses its own names, so phone and desktop can run side by side.
 */
test.describe.configure({ mode: "serial" });

let names: { renter: string; phone: string; property: string; occupied: string; vacant: string };
let occupiedUnitUrl = "";

test.beforeAll(() => {
  const run = runNames(3);
  names = {
    renter: `E2E Renter ${run.tag}`,
    phone: run.phone(0),
    property: `E2E Property ${run.tag}`,
    occupied: `E2E-${run.tag}-1`,
    vacant: `E2E-${run.tag}-2`,
  };
});

async function addUnit(page: Page, unitNumber: string) {
  await expect(page.getByRole("heading", { name: "Add unit" })).toBeVisible();
  await expect(page.getByLabel("Property")).toHaveValue(/.+/);
  await page.getByLabel("Unit number").fill(unitNumber);
  await page.getByLabel("Asking rent (RM) · optional").fill("1800");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 2, name: unitNumber })).toBeVisible();
}

test.describe("as an Admin", () => {
  test.use({ storageState: authFile("admin") });

  test("TC-E2E-001 renter, property, units, tenancy and the first month's rent", async ({ page }) => {
    // A renter.
    await page.goto("/renters/new");
    await page.getByLabel("Full name").fill(names.renter);
    await page.getByLabel("Phone", { exact: true }).fill(names.phone);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { level: 2, name: names.renter })).toBeVisible();

    // A property; saving it goes straight on to its first unit.
    await page.goto("/properties/new");
    await page.getByLabel("Property name").fill(names.property);
    await page.getByLabel("Address").fill("1 Jalan Ujian");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toContainText(`${names.property} added`);
    await addUnit(page, names.occupied);
    await expect(page.getByText("Vacant", { exact: true }).first()).toBeVisible();
    occupiedUnitUrl = new URL(page.url()).pathname;

    // A second unit, which stays Vacant for the Agent to see.
    await page.goto("/units/new");
    await page.getByLabel("Property").selectOption({ label: names.property });
    await addUnit(page, names.vacant);

    // A tenancy for the first unit, starting today (the form's defaults: today, 12 months, the asking rent).
    await page.goto(occupiedUnitUrl);
    await page.getByRole("link", { name: "New tenancy" }).click();
    await page.getByRole("searchbox", { name: "Find a renter" }).fill(names.renter);
    await page.getByRole("button", { name: new RegExp(names.renter) }).click();
    await page.getByRole("button", { name: "Save tenancy" }).click();
    await expect(page.getByRole("heading", { level: 2, name: names.renter })).toBeVisible();
    await expect(page.getByText(`Tenancy · ${names.occupied} · ${names.property}`)).toBeVisible();

    // Month 1 is due today: record it as paid in full.
    await page.getByRole("button", { name: /Month 1 Due RM 1,800\.00/ }).click();
    await page.getByRole("button", { name: "Record payment" }).click();
    await expect(page.getByLabel("Amount (RM)")).toHaveValue("1800.00");
    await page.getByLabel("Method").selectOption({ label: "Bank transfer" });
    await page.getByRole("button", { name: "Save payment" }).click();
    await expect(page.getByRole("button", { name: /Month 1 Due/ })).toHaveCount(0);
    await page.getByRole("button", { name: /Show all 12 months/ }).click();
    await expect(page.getByRole("button", { name: /Month 1 Paid/ })).toBeVisible();

    // The unit is now Occupied by the renter.
    await page.goto(occupiedUnitUrl);
    await expect(page.getByText("Occupied", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: new RegExp(names.renter) }).first()).toBeVisible();
  });

  test("TC-DEL-002 a unit and a renter with a tenancy are kept", async ({ page }) => {
    expect(occupiedUnitUrl, "Run the whole file: this test uses the tenancy the test before adds").not.toBe(
      "",
    );
    await page.goto(`${occupiedUnitUrl}/edit`);
    await page.getByRole("button", { name: /^Delete unit/ }).click();
    await page.getByRole("button", { name: `Delete ${names.occupied}` }).click();
    await expect(page.getByText("This unit still has tenancies. Delete them first.")).toBeVisible();

    await page.goto("/renters");
    await page.getByRole("searchbox", { name: "Find a renter" }).fill(names.renter);
    await page.getByRole("link", { name: new RegExp(names.renter) }).click();
    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByRole("button", { name: /^Delete renter/ }).click();
    await page.getByRole("button", { name: `Delete ${names.renter}` }).click();
    await expect(page.getByText("This renter has tenancies, so their record is kept.")).toBeVisible();
  });
});

test.describe("as an Agent", () => {
  test.use({ storageState: authFile("agent") });

  test("TC-E2E-002 sees the Vacant unit only, and no renters", async ({ page }) => {
    expect(occupiedUnitUrl, "Run the whole file: this test checks the units the Admin test adds").not.toBe(
      "",
    );
    await page.goto("/units");
    await expect(page.getByRole("link", { name: names.vacant }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: names.occupied })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Renters" })).toHaveCount(0);

    // An occupied unit's address: as if it didn't exist.
    await page.goto(occupiedUnitUrl);
    await expect(page.getByText(/does not exist or is no longer available/)).toBeVisible();
    await expect(page.getByText(names.renter)).toHaveCount(0);

    // Renters: sent Home.
    await page.goto("/renters");
    await expect(page.getByRole("heading", { name: "Hello, E2E Agent" })).toBeVisible();
  });
});
