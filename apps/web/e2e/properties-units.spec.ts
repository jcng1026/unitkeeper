import { type Locator, type Page, expect, test } from "@playwright/test";
import { authFile } from "./env.ts";
import { field, runNames, saveAndExpectHeading } from "./helpers.ts";

/**
 * Properties and units end to end (US-06, US-08, US-09, US-19, CR-006, CR-008; dev guide §6.8, §6.10, §6.11,
 * §6.19, §6.24): every form, filter, status change and delete an Admin has, then what the Agent may see of it.
 * The Agent tests check the units the Admin tests add, so the file runs in order.
 */
test.describe.configure({ mode: "serial" });

let run: ReturnType<typeof runNames>;
let names: { main: string; other: string; empty: string };
const unitUrls: Record<string, string> = {};

test.beforeAll(() => {
  run = runNames(1);
  names = {
    main: `E2E Residensi ${run.tag}`,
    other: `E2E Other ${run.tag}`,
    empty: `E2E Empty ${run.tag}`,
  };
});

async function addProperty(page: Page, name: string, extra?: { postcode?: string; state?: string }) {
  await page.goto("/properties/new");
  await field(page, "Property name").fill(name);
  await field(page, "Address").fill("1 Jalan Ujian");
  if (extra?.postcode) await field(page, "Postcode").fill(extra.postcode);
  if (extra?.state) await page.getByLabel("State").selectOption({ label: extra.state });
  await saveAndExpectHeading(page, "Add unit");
  await expect(page.getByRole("status")).toHaveText(`${name} added. Add its units next.`);
}

async function addUnit(
  page: Page,
  property: string,
  unit: { number: string; beds?: string; baths?: string; rent?: string },
) {
  await page.goto("/units/new");
  await page.getByLabel("Property").selectOption({ label: property });
  await field(page, "Unit number").fill(unit.number);
  if (unit.beds) await field(page, "Bedrooms").fill(unit.beds);
  if (unit.baths) await field(page, "Bathrooms").fill(unit.baths);
  if (unit.rent) await field(page, "Asking rent (RM)").fill(unit.rent);
  await saveAndExpectHeading(page, unit.number);
  unitUrls[`${property}/${unit.number}`] = new URL(page.url()).pathname;
}

/** The unit numbers listed on the Units page, in order (a table row on desktop, a card on the phone). */
const listedUnits = async (page: Page) =>
  (await page.getByRole("link", { name: /^[A-Z]-\d/ }).allInnerTexts()).map((text) => text.split(/\s/)[0]);

/**
 * Sets the Units page's filters: in the page on desktop; on the phone behind *Filter*, in a dialog closed with
 * *Show N units*.
 */
async function filterUnits(page: Page, set: (filters: Locator) => Promise<unknown>) {
  await expect(page.getByRole("heading", { level: 2, name: "Units" })).toBeVisible();
  const open = page.getByRole("button", { name: /^Filter/ });
  const phone = test.info().project.name === "phone";
  if (phone) await open.click();
  const filters = phone ? page.getByRole("dialog", { name: "Filter units" }) : page.locator("main");
  await set(filters);
  if (phone) await filters.getByRole("button", { name: /^Show \d+ units?$/ }).click();
}

const onlyProperty = (property: string) => (filters: Locator) =>
  filters.getByRole("combobox", { name: "Property" }).selectOption({ label: property });

async function setStatus(page: Page, status: string, reason?: string) {
  await page.getByLabel("New status").selectOption({ label: status });
  if (reason) await page.getByLabel("Reason · optional").fill(reason);
  await page.getByRole("button", { name: "Save status" }).click();
  await expect(page.locator(".status").first()).toHaveText(status);
}

test.describe("as an Admin", () => {
  test.use({ storageState: authFile("admin") });

  test("TC-PROP-001 add a property: required fields, postcode, then straight on to its units; edit it", async ({
    page,
  }) => {
    await page.goto("/properties/new");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Enter the property name")).toBeVisible();
    await expect(page.getByText("Enter the address")).toBeVisible();

    await field(page, "Property name").fill(names.main);
    await field(page, "Address").fill("1 Jalan Ujian");
    await field(page, "Postcode").fill("5510");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("A postcode has 5 digits")).toBeVisible();

    await field(page, "Postcode").fill("55100");
    await page.getByLabel("State").selectOption({ label: "W.P. Kuala Lumpur" });
    await saveAndExpectHeading(page, "Add unit");
    await expect(page.getByRole("status")).toHaveText(`${names.main} added. Add its units next.`);
    await expect(page.getByLabel("Property")).toHaveValue(/.+/);
    await expect(page.getByLabel("Property").locator("option:checked")).toHaveText(names.main);

    // Edit: add a city; the list shows it.
    await page.goto("/properties");
    await page.getByRole("link", { name: `Edit ${names.main}` }).click();
    await expect(page.getByRole("heading", { name: "Edit property" })).toBeVisible();
    await expect(field(page, "Property name")).toHaveValue(names.main);
    await field(page, "City").fill("Kuala Lumpur");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("link", { name: new RegExp(`${names.main} 1 Jalan Ujian, 55100, Kuala Lumpur`) }),
    ).toBeVisible();
  });

  test("TC-PROP-002 add units: whole numbers, RM with cents, one number per property, listed in number order", async ({
    page,
  }) => {
    await page.goto("/units/new");
    await page.getByLabel("Property").selectOption({ label: names.main });
    await field(page, "Unit number").fill("B-12-1");
    await field(page, "Bedrooms").fill("three");
    await field(page, "Asking rent (RM)").fill("1,800.50");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Enter a whole number")).toBeVisible();
    await field(page, "Bedrooms").fill("3");
    await field(page, "Bathrooms").fill("2");
    await saveAndExpectHeading(page, "B-12-1");
    unitUrls[`${names.main}/B-12-1`] = new URL(page.url()).pathname;
    await expect(page.getByText("Vacant", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: "RM 1,800.50" })).toBeVisible();

    // The same number again, in lower case: refused in this property, fine in another.
    await page.goto("/units/new");
    await page.getByLabel("Property").selectOption({ label: names.main });
    await field(page, "Unit number").fill("b-12-1");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("This property already has a unit with this number.")).toBeVisible();
    await addProperty(page, names.other);
    await addUnit(page, names.other, { number: "B-12-1" });

    // More units, then the list for this property: numbers in number order.
    await addUnit(page, names.main, { number: "B-2-1", beds: "1", baths: "1", rent: "1200" });
    await addUnit(page, names.main, { number: "A-10", beds: "3", baths: "1", rent: "1600" });
    await addUnit(page, names.main, { number: "A-9" });
    await page.goto("/units");
    await filterUnits(page, onlyProperty(names.main));
    await expect.poll(() => listedUnits(page)).toEqual(["A-9", "A-10", "B-2-1", "B-12-1"]);
  });

  test("TC-PROP-005 status by hand: what each status may become, with the history", async ({ page }) => {
    await page.goto(unitUrls[`${names.main}/A-9`] ?? "");
    const choices = page.getByLabel("New status").locator("option");
    await expect(choices).toHaveText(["Choose…", "Reserved", "Unavailable"]);
    await expect(page.getByText(/^Unit added · E2E Admin · /)).toBeVisible();

    await setStatus(page, "Reserved", "Booking fee paid");
    await expect(choices).toHaveText(["Choose…", "Vacant"]);
    await expect(page.getByText("“Booking fee paid”")).toBeVisible();

    await setStatus(page, "Vacant");
    await setStatus(page, "Unavailable");
    await expect(choices).toHaveText(["Choose…", "Vacant"]);
    await setStatus(page, "Vacant");
    await setStatus(page, "Reserved", "Held for the Agent test");
  });

  test("TC-PROP-009 the units list's filters narrow it, survive a reload and clear", async ({ page }) => {
    await page.goto("/units");
    await filterUnits(page, onlyProperty(names.main));
    await expect.poll(() => listedUnits(page)).toEqual(["A-9", "A-10", "B-2-1", "B-12-1"]);

    await filterUnits(page, (f) =>
      f.getByRole("combobox", { name: "Status" }).selectOption({ label: "Reserved" }),
    );
    await expect.poll(() => listedUnits(page)).toEqual(["A-9"]);
    await filterUnits(page, (f) =>
      f.getByRole("combobox", { name: "Status" }).selectOption({ label: "All statuses" }),
    );

    await filterUnits(page, (f) =>
      f.getByRole("combobox", { name: "Bedrooms" }).selectOption({ label: "3+ bedrooms" }),
    );
    await expect.poll(() => listedUnits(page)).toEqual(["A-10", "B-12-1"]);
    await filterUnits(page, (f) =>
      f.getByRole("combobox", { name: "Bathrooms" }).selectOption({ label: "2+ bathrooms" }),
    );
    await expect.poll(() => listedUnits(page)).toEqual(["B-12-1"]);
    await filterUnits(page, (f) =>
      f.getByRole("combobox", { name: "Bathrooms" }).selectOption({ label: "Any bathrooms" }),
    );

    // Rent: each box applies on Enter (or on leaving it); text that isn't an amount is marked and not applied.
    await filterUnits(page, async () => {
      await field(page, "Rent from RM").fill("cheap");
      await field(page, "Rent from RM").press("Enter");
      await expect(field(page, "Rent from RM")).toHaveAttribute("aria-invalid", "true");
      await field(page, "Rent from RM").fill("1,500");
      await field(page, "Rent from RM").press("Enter");
      await expect(page.getByRole("button", { name: "Remove filter: RM 1,500 – …" })).toBeAttached();
      await field(page, "Rent up to RM").fill("1700");
      await field(page, "Rent up to RM").press("Enter");
    });
    // 3+ bedrooms and RM 1,500–1,700: A-10 (RM 1,600); B-12-1 (RM 1,800.50) is over.
    await expect.poll(() => listedUnits(page)).toEqual(["A-10"]);

    // Reloading keeps every filter.
    await page.reload();
    for (const chip of [names.main, "3+ bedrooms", "RM 1,500 – 1700"])
      await expect(page.getByRole("button", { name: `Remove filter: ${chip}` })).toBeVisible();
    await expect.poll(() => listedUnits(page)).toEqual(["A-10"]);

    // Chips take filters away one at a time.
    await page.getByRole("button", { name: "Remove filter: RM 1,500 – 1700" }).click();
    await expect.poll(() => listedUnits(page)).toEqual(["A-10", "B-12-1"]);
    await page.getByRole("button", { name: "Remove filter: 3+ bedrooms" }).click();
    await expect.poll(() => listedUnits(page)).toEqual(["A-9", "A-10", "B-2-1", "B-12-1"]);

    // Filters that leave nothing: "Clear filters" resets them all.
    await filterUnits(page, (f) =>
      f.getByRole("combobox", { name: "Status" }).selectOption({ label: "Unavailable" }),
    );
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByRole("button", { name: /^Remove filter/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^A-9/ }).first()).toBeVisible();
  });

  test("TC-DOC-013 unit photos: add, caption, remove", async ({ page }) => {
    await page.goto(unitUrls[`${names.main}/B-12-1`] ?? "");
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles(["e2e/fixtures/room.jpg", "e2e/fixtures/room.jpg"]);
    await expect(page.getByText("For viewings · 2 of 60")).toBeVisible({ timeout: 20_000 });

    await page.getByRole("button", { name: "Unit photo 1" }).click();
    const dialog = page.getByRole("dialog", { name: "Unit photo 1" });
    await dialog.getByLabel("Caption · optional").fill("Living room");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: /Living room/ })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();

    await page.getByRole("button", { name: "Unit photo 2" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Remove photo/ })
      .click();
    const confirm = page
      .getByRole("dialog")
      .getByRole("button", { name: /^Remove/ })
      .last();
    if (await confirm.isVisible()) await confirm.click();
    await expect(page.getByText("For viewings · 1 of 60")).toBeVisible();
  });

  test("TC-DEL-001 deletes: a property with units is kept; a unit, then the empty property, go", async ({
    page,
  }) => {
    await addProperty(page, names.empty);
    await addUnit(page, names.empty, { number: "Z-1" });

    await page.goto("/properties");
    await page.getByRole("link", { name: `Edit ${names.empty}` }).click();
    await page.getByRole("button", { name: /^Delete property/ }).click();
    await page.getByRole("button", { name: `Delete ${names.empty}` }).click();
    await expect(page.getByText("This property still has units. Delete them first.")).toBeVisible();

    await page.goto(`${unitUrls[`${names.empty}/Z-1`]}/edit`);
    await page.getByRole("button", { name: /^Delete unit/ }).click();
    await page.getByRole("button", { name: "Delete Z-1" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Units" })).toBeVisible();
    await filterUnits(page, onlyProperty(names.empty));
    await expect(page.getByRole("link", { name: "Z-1" })).toHaveCount(0);

    await page.goto("/properties");
    await page.getByRole("link", { name: `Edit ${names.empty}` }).click();
    await page.getByRole("button", { name: /^Delete property/ }).click();
    await page.getByRole("button", { name: `Delete ${names.empty}` }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Properties" })).toBeVisible();
    await expect(page.getByText(names.empty)).toHaveCount(0);
  });

  test("TC-SRCH-001 search finds units by number and by property name, in any case", async ({ page }) => {
    await page.goto("/search");
    await page.getByRole("searchbox", { name: "Search" }).fill(names.main.toUpperCase());
    await expect(page.getByRole("link", { name: /A-10/ }).first()).toBeVisible();
    await page.getByRole("searchbox", { name: "Search" }).fill(`zz-${run.tag}`);
    await expect(page.getByText(`Nothing matches “zz-${run.tag}”.`)).toBeVisible();
  });
});

test.describe("as an Agent", () => {
  test.use({ storageState: authFile("agent") });

  test.beforeEach(() => {
    expect(
      unitUrls[`${names.main}/A-9`],
      "Run the whole file: these tests check the Admin tests' units",
    ).toBeTruthy();
  });

  test("TC-ACL-002 available units only, read-only, with photos", async ({ page }) => {
    await page.goto("/units");
    await filterUnits(page, onlyProperty(names.main));
    // A-9 is Reserved: not listed.
    await expect.poll(() => listedUnits(page)).toEqual(["A-10", "B-2-1", "B-12-1"]);
    await filterUnits(page, (f) =>
      expect(f.getByRole("combobox", { name: "Status" }).locator("option")).toHaveText([
        "All statuses",
        "Vacant",
        "Notice given",
      ]),
    );
    await expect(page.getByRole("link", { name: "Add unit" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Properties" })).toHaveCount(0);

    await page.goto(unitUrls[`${names.main}/B-12-1`] ?? "");
    await expect(page.getByRole("heading", { level: 2, name: "B-12-1" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Living room/ })).toBeVisible();
    for (const adminOnly of ["Edit unit", "New tenancy"])
      await expect(page.getByRole("link", { name: adminOnly })).toHaveCount(0);
    for (const adminOnly of ["Add photos", "Save status"])
      await expect(page.getByRole("button", { name: adminOnly })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Status history" })).toHaveCount(0);
    await page.getByRole("button", { name: /Living room/ }).click();
    await expect(page.getByRole("button", { name: /Remove photo/ })).toHaveCount(0);
    await expect(page.getByLabel("Caption · optional")).toHaveCount(0);
  });

  test("TC-ACL-004 a Reserved unit and the Admin pages are out of reach", async ({ page }) => {
    await page.goto(unitUrls[`${names.main}/A-9`] ?? "");
    await expect(page.getByText("This unit does not exist or is no longer available to you.")).toBeVisible();

    for (const adminPage of [`${unitUrls[`${names.main}/A-10`]}/edit`, "/units/new", "/properties"]) {
      await page.goto(adminPage);
      await expect(page.getByRole("heading", { name: "Hello, E2E Agent" })).toBeVisible();
    }

    await page.goto("/search");
    await page.getByRole("searchbox", { name: "Search" }).fill(names.main);
    await expect(page.getByRole("link", { name: /A-10/ }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /A-9/ })).toHaveCount(0);
  });
});
