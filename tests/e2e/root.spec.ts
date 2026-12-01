import { expect, test } from "./fixtures";

// Root routing after the authorised change to next.config.ts: "/" opens the working RSVP evaluator, the older interface demo stays at
// /dashboard. tests/e2e/smoke.spec.ts (a frozen M0/M1 file) still asserts the OLD root behaviour and is intentionally left untouched.

test.describe("routes: the new dashboard is the product, the old evaluator is gone", () => {
  const forbidden = [/RSVP Evaluator/i, /log ?in/i, /sign ?(in|up)/i, /password/i, /api key/i];

  test("/ is the company homepage (no redirect, no login, no old evaluator); its dashboard links open the Overview at /lab", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Thoughtful events. Seamlessly managed.",
    );
    await expect(page.getByLabel("Workbook file")).toHaveCount(0);
    for (const re of forbidden) await expect(page.getByText(re)).toHaveCount(0);
    const dashboardLinks = page.getByRole("link", { name: /RSVP Dashboard/ });
    expect(await dashboardLinks.count()).toBeGreaterThan(0);
    for (const href of await dashboardLinks.evaluateAll((els) =>
      els.map((e) => e.getAttribute("href")),
    ))
      expect(href).toBe("/lab");
    await dashboardLinks.first().click();
    await expect(page).toHaveURL(/\/lab$/);
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await expect(page.getByTestId("kpi-confirmed")).toHaveText("0");
  });

  test("/lab and /lab#upload show the same dashboard, not an upload-first screen", async ({
    page,
  }) => {
    for (const path of ["/lab", "/lab#upload"]) {
      const res = await page.goto(path);
      if (!path.includes("#")) expect(res?.status(), path).toBe(200);
      await expect(page).toHaveURL(/\/lab(#upload)?$/);
      await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
      await expect(page.getByLabel("Workbook file")).toHaveCount(0);
    }
  });

  test("/lab/overview redirects to /lab; /lab/events lists events; unknown routes are a proper 404", async ({
    page,
  }) => {
    await page.goto("/lab/overview");
    await expect(page).toHaveURL(/\/lab$/);
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    const events = await page.goto("/lab/events");
    expect(events?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Events" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Create event" }).first()).toBeVisible();
    for (const path of ["/lab/evaluator", "/lab/upload", "/evaluator"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(404);
      await expect(page.getByText(/RSVP Evaluator/i)).toHaveCount(0);
    }
  });

  test("no login, signup, password prompt, avatar, profile, demo host name or link to another interface on any console page", async ({
    page,
  }) => {
    const paths = [
      "/lab",
      "/lab/events",
      "/lab/events/new",
      "/lab/event",
      "/lab/guests",
      "/lab/inbox",
      "/lab/activity",
      "/lab/waitlist",
      "/lab/reports",
      "/lab/evaluations",
      "/lab/settings",
    ];
    for (const path of paths) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page.locator('input[type="password"]'), path).toHaveCount(0);
      await expect(
        page.locator(
          'img[alt*="avatar" i], img[alt*="profile" i], [aria-label*="profile" i], [aria-label*="account" i]',
        ),
        path,
      ).toHaveCount(0);
      await expect(
        page.locator('a[href="/dashboard"], a[href="/events"], a[href="/guests"]'),
        path,
      ).toHaveCount(0);
      const text = (await page.locator("body").innerText()).toLowerCase();
      for (const word of ["welcome dinner", "james gunn"])
        expect(text, `${path}: ${word}`).not.toContain(word);
      const auth = /log ?in|sign ?(in|up)|register|account|profile/i;
      await expect(page.getByRole("link", { name: auth }), path).toHaveCount(0);
      await expect(page.getByRole("button", { name: auth }), path).toHaveCount(0);
      await expect(
        page.getByRole("textbox", { name: /password|username|e-?mail address/i }),
        path,
      ).toHaveCount(0);
    }
  });

  test("legacy interface-demo routes lead to the new dashboard and never show the old demo host or avatar", async ({
    page,
  }) => {
    for (const path of [
      "/dashboard",
      "/dashboard/timeline",
      "/dashboard/does-not-exist",
      "/events",
      "/guests",
    ]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page, path).toHaveURL(/\/lab$/);
      await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
      const text = (await page.locator("body").innerText()).toLowerCase();
      for (const word of ["welcome dinner", "james gunn", "demo mode", "runagent"])
        expect(text, `${path}: ${word}`).not.toContain(word);
      await expect(page.locator('img[alt*="avatar" i], img[alt*="profile" i]'), path).toHaveCount(
        0,
      );
    }
  });
});
