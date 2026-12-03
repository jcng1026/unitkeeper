import { expect, test } from "@playwright/test";
import { authFile } from "./env.ts";
import { runNames } from "./helpers.ts";

/**
 * Viewings end to end (US-27, US-38, US-28; dev guide §6.31), on a phone and a desktop: an Admin adds a unit; the
 * Agent requests a viewing of it with a prospect; the Admin approves it from Home; the Agent sees it approved,
 * with themselves as "Assigned & attending". The tests use each other's data, so the file runs in order.
 */
test.describe.configure({ mode: "serial" });

let names: {
  property: string;
  unit: string;
  prospect: string;
  phone: string;
  time: string;
  later: string;
  day: string;
};
let unitUrl = "";
let viewingUrl = "";
let moveUrl = "";
/** A day in Malaysia, as the date box takes it: `days` from now. */
const malaysiaDay = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(
    new Date(Date.now() + days * 86_400_000),
  );

test.beforeAll(() => {
  const run = runNames(4);
  names = {
    property: `E2E Viewings ${run.tag}`,
    unit: `VW-${run.tag}`,
    prospect: `Prospect ${run.letters}`,
    phone: run.phone(0),
    // Phone and desktop share one Agent: at the same time, the second request would be warned of an overlap.
    time: test.info().project.name === "phone" ? "10:00" : "15:00",
    later: test.info().project.name === "phone" ? "11:00" : "16:30",
    // Chosen once, so a run that crosses midnight still looks for the day it booked.
    day: malaysiaDay(1),
  };
});

test.describe("as an Admin", () => {
  test.use({ storageState: authFile("admin") });

  test("TC-E2E-003 a unit to show", async ({ page }) => {
    await page.goto("/properties/new");
    await page.getByLabel("Property name").fill(names.property);
    await page.getByLabel("Address").fill("3 Jalan Ujian");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { name: "Add unit" })).toBeVisible();
    await page.getByLabel("Unit number").fill(names.unit);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { level: 2, name: names.unit })).toBeVisible();
    unitUrl = new URL(page.url()).pathname;
  });
});

test.describe("as an Agent", () => {
  test.use({ storageState: authFile("agent") });

  test("TC-E2E-004 US-27 the Agent requests a viewing from the unit page", async ({ page }) => {
    expect(unitUrl, "Run the whole file: this test books the unit the Admin test adds").not.toBe("");
    await page.goto(unitUrl);
    await page.getByRole("link", { name: "Request a viewing" }).click();
    await expect(page.getByRole("heading", { name: "Request a viewing" })).toBeVisible();
    await page.getByLabel(/^Date/).fill(names.day);
    await page.getByLabel(/^Start time/).fill(names.time);
    await page.getByLabel(/^Prospect's name/).fill(names.prospect);
    await page.getByLabel(/^Phone/).fill(names.phone);
    await page.getByRole("button", { name: "Request a viewing" }).click();
    await expect(page.getByText("Request sent. An Admin will approve or decline it.")).toBeVisible();
    await expect(page.getByText("Waiting for an Admin to approve it.")).toBeVisible();
    await expect(page.getByText("E2E Agent (Agent) — Assigned & attending")).toBeVisible();
    viewingUrl = new URL(page.url()).pathname;
  });
});

test.describe("as an Admin, again", () => {
  test.use({ storageState: authFile("admin") });

  test("TC-E2E-005 US-38 the Admin approves it from Home", async ({ page }) => {
    expect(viewingUrl, "Run the whole file: this test approves the Agent test's request").not.toBe("");
    await page.goto("/");
    const card = page.locator(".request-group").filter({ hasText: names.unit });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Approve" }).click();
    await expect(card).toHaveCount(0);
    await page.goto(viewingUrl);
    await expect(page.getByText(names.prospect)).toBeVisible();
    await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  });
});

test.describe("as the Agent, again", () => {
  test.use({ storageState: authFile("agent") });

  test("TC-E2E-006 the Agent sees it approved, on their Home and its page", async ({ page }) => {
    expect(viewingUrl, "Run the whole file").not.toBe("");
    await page.goto("/");
    // The viewing itself (its "approved" notification names the unit too).
    const mine = page.locator(".viewing-row").filter({ hasText: names.unit });
    await expect(mine).toBeVisible();
    await expect(mine.getByText("Approved")).toBeVisible();
    await mine.click();
    await expect(page.getByText(names.phone)).toBeVisible();
  });
});

test.describe("as the Agent, moving it", () => {
  test.use({ storageState: authFile("agent") });

  test("TC-E2E-007 US-38 the Agent asks to move the approved viewing; it stays until approved", async ({
    page,
  }) => {
    expect(viewingUrl, "Run the whole file").not.toBe("");
    await page.goto(viewingUrl);
    await page.getByRole("button", { name: "Ask to move" }).click();
    await page.getByLabel(/^Start time/).fill(names.later);
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(
      page.getByText("Request sent. The viewing stays as it is until an Admin approves the change."),
    ).toBeVisible();
    moveUrl = new URL(page.url()).pathname;
    await page.goto(viewingUrl);
    await expect(page.getByText("A change to this viewing is waiting for an Admin.")).toBeVisible();
    await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  });
});

test.describe("as the Admin, approving the move", () => {
  test.use({ storageState: authFile("admin") });

  test("TC-E2E-008 the Admin approves the new time from Home; the old one gives way", async ({ page }) => {
    expect(moveUrl, "Run the whole file").not.toBe("");
    await page.goto("/");
    const card = page.locator(".request-group").filter({ hasText: names.unit });
    await expect(card.getByText("Change")).toBeVisible();
    await card.getByRole("button", { name: "Approve" }).click();
    await expect(card).toHaveCount(0);
    await page.goto(moveUrl);
    await expect(page.getByText("Approved", { exact: true })).toBeVisible();
    await page.goto(viewingUrl);
    await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  });
});

test.describe("the calendar", () => {
  test.use({ storageState: authFile("admin") });

  test("TC-E2E-009 US-31 the Admin finds tomorrow's viewing on the calendar's day view, and it opens", async ({
    page,
  }) => {
    expect(moveUrl, "Run the whole file").not.toBe("");
    await page.goto("/calendar");
    await page.getByRole("button", { name: "Day", exact: true }).click();
    // From today to the booked day (one day, or none if the run crossed midnight).
    const days = Math.round((Date.parse(names.day) - Date.parse(malaysiaDay(0))) / 86_400_000);
    for (let i = 0; i < days; i++) await page.getByRole("button", { name: "Next" }).click();
    const event = page.getByRole("link", { name: new RegExp(`Viewing ${names.later}.*${names.unit}`) });
    await expect(event).toBeVisible();
    await event.click();
    await expect(page).toHaveURL(new RegExp(`${moveUrl}$`));
  });
});
