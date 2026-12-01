import { expect, test } from "@playwright/test";

test("public URL opens the company homepage with no login wall, and the dashboard is one click away", async ({
  page,
}) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Thoughtful events");
  await expect(page.getByLabel(/password/i)).toHaveCount(0);
  await expect(page.getByRole("link", { name: /log ?in|sign ?(in|up)/i })).toHaveCount(0);
  await page.getByRole("link", { name: "Open RSVP Dashboard" }).first().click();
  await expect(page).toHaveURL(/\/lab$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Overview");
});
