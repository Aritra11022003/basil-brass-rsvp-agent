import { expect, test } from "@playwright/test";

test("public URL opens the dashboard directly with no login wall", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome Dinner");
  await expect(page.getByLabel(/password/i)).toHaveCount(0);
  await expect(page.getByRole("link", { name: /log ?in|sign ?(in|up)/i })).toHaveCount(0);
});
