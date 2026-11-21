import { expect, test } from "@playwright/test";

test("guided sign-in renders, validates and switches language", async ({ page }, testInfo) => {
  await page.goto("/login");

  await expect(page.getByRole("heading", { name: "Sign in with your invited email" })).toBeVisible();
  await expect(page).toHaveTitle("UnitKeeper");

  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Enter your email address")).toBeVisible();

  await page.getByRole("button", { name: "中文" }).click();
  await expect(page.getByRole("heading", { name: "使用受邀邮箱登录" })).toBeVisible();

  // Desktop shows the guide panel; the phone shows the hint card instead.
  const guide = page.getByText("两个步骤，大约 20 秒");
  if (testInfo.project.name === "desktop") await expect(guide).toBeVisible();
  else await expect(guide).toBeHidden();
});
