import { expect, test } from "@playwright/test";

// Root routing after the authorised change to next.config.ts: "/" opens the working RSVP evaluator, the older interface demo stays at
// /dashboard. tests/e2e/smoke.spec.ts (a frozen M0/M1 file) still asserts the OLD root behaviour and is intentionally left untouched.

test.describe("root URL opens the working evaluator", () => {
  test("/ redirects to /lab with no login wall, no API-key form and no preloaded data", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/lab$/);
    await expect(page.getByRole("heading", { level: 1, name: /RSVP Evaluator/ })).toBeVisible();
    await expect(page.getByLabel("Workbook file")).toBeVisible();
    await expect(page.getByLabel(/password|api key/i)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /log ?in|sign ?(in|up)/i })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /Simulated inbox/ })).toHaveCount(0); // nothing preloaded
  });

  test("/lab works directly", async ({ page }) => {
    const response = await page.goto("/lab");
    expect(response?.status()).toBe(200);
    await expect(page.getByLabel("Workbook file")).toBeVisible();
  });

  test("the older interface demo is still reachable at /dashboard and from the evaluator header", async ({
    page,
  }) => {
    const direct = await page.goto("/dashboard");
    expect(direct?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome Dinner");
    await page.goto("/lab");
    await page.getByRole("link", { name: /Interface demo/ }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome Dinner");
  });

  test("/events, /guests and a dashboard section still load", async ({ page }) => {
    for (const path of ["/events", "/guests", "/dashboard/timeline"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    }
  });
});
