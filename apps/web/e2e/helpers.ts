import { type Page, expect, test } from "@playwright/test";

/**
 * Names for one spec file's run. Phone and desktop run side by side in the same database, and so do the spec
 * files, so every property, unit and renter carries the project's name and the time; phone numbers and ID numbers
 * differ too, because the same one twice gets the "this renter may already exist" question. `file` (1–9, one per
 * spec file) keeps two files' numbers apart even when they start in the same moment.
 */
export function runNames(file: number) {
  const project = test.info().project.name;
  const tag = `${project}-${Date.now().toString(36)}`;
  // 2 on the phone, 3 on desktop; then the file; then the time.
  const code = `${project === "phone" ? "2" : "3"}${file}`;
  const time = String(Date.now()).slice(-5);
  return {
    tag,
    /**
     * The tag in letters only, for a name typed into a search: a search with a digit in it is taken for a phone or ID
     * number, so it doesn't become the new renter's name.
     */
    letters: tag.replace(/\d/g, (d) => "abcdefghij"[Number(d)] ?? "x").replace(/-/g, " "),
    /** A Malaysian mobile number (012-…), different per project, file, run and `n` (0–9). */
    phone: (n = 0) => `012-${code}${n} ${time.slice(1)}`,
    /** An NRIC, different per project and run; its last 4 digits are what the renter search matches. */
    nric: (n = 0) => `90${code}${n}0-14-${time.slice(1)}`,
    /** A passport number, different per project and run. */
    passport: `a${code}${time}`,
  };
}

/** A form field by the start of its label: once a field shows an error, the error joins its label. */
export const field = (page: Page, label: string) =>
  page.getByRole("textbox", { name: new RegExp(`^${label.replace(/[()]/g, "\\$&")}( |$)`) });

/** Saves a form and waits for the page it leads to (its level-2 heading). */
export async function saveAndExpectHeading(page: Page, heading: string) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: heading })).toBeVisible();
}
