import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test as setup } from "@playwright/test";
import { ACCOUNTS_FILE, OWNER_URL, ROOT, authFile } from "./env.ts";
import { totpNow } from "./totp.ts";

interface Account {
  role: "admin" | "agent";
  email: string;
  displayName: string;
  password: string;
  totpSecret: string;
}

setup("empty e2e database with an Admin and an Agent, each signed in once", async ({ browser }) => {
  setup.setTimeout(120_000);
  execSync("npm run e2e:setup -w @unitkeeper/api", {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL_OWNER: OWNER_URL },
    stdio: "inherit",
  });
  const { accounts } = JSON.parse(readFileSync(ACCOUNTS_FILE, "utf8")) as { accounts: Account[] };

  for (const account of accounts) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email").fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(
      page.getByRole("heading", { name: "Enter the code from your authenticator app" }),
    ).toBeVisible();
    await page.getByLabel("Digit 1").click();
    await page.keyboard.type(totpNow(account.totpSecret));
    await page.getByRole("button", { name: "Verify" }).click();

    await expect(page.getByRole("heading", { name: `Hello, ${account.displayName}` })).toBeVisible();
    await context.storageState({ path: authFile(account.role) });
    await context.close();
  }
});
