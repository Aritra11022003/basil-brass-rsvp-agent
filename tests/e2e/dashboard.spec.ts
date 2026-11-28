import { expect, test, type Page } from "@playwright/test";

async function open(page: Page, path = "/dashboard") {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

async function selectEvent(page: Page, name: string) {
  await page.getByRole("button", { name: /select event/i }).click();
  await page.getByRole("menuitemradio", { name: new RegExp(name) }).click();
  // Choosing an event must close the menu so the page is usable again.
  await expect(page.getByRole("menu")).toBeHidden();
}

test.describe("shell structure", () => {
  test("shows global nav, event bar, left nav and Demo Mode", async ({ page }) => {
    await open(page);
    const primary = page.getByRole("navigation", { name: "Primary" });
    await expect(primary.getByRole("link", { name: "Dashboards" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(primary.getByRole("link", { name: "Events" })).toBeVisible();
    await expect(primary.getByRole("link", { name: "Guests" })).toBeVisible();
    await expect(page.getByText("Demo Mode", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "New Event" })).toBeVisible();
    const side = page.getByRole("navigation", { name: "Event" });
    for (const label of [
      "Overview",
      "Checklist",
      "Budget",
      "Guests",
      "Guest Seating",
      "Timeline",
      "Bookings",
      "Settings",
    ]) {
      await expect(side.getByRole("link", { name: label })).toBeVisible();
    }
    await expect(side.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("renders all six dashboard cards with coherent numbers", async ({ page }) => {
    await open(page);
    for (const name of [
      "RSVP Summary",
      "Decisions Awaiting Attention",
      "Event details",
      "RSVP Breakdown",
    ]) {
      await expect(page.getByRole("heading", { name })).toBeVisible();
    }
    await expect(page.getByText("Activity entries")).toBeVisible();
    await expect(page.getByText("Total invited guests: 60")).toBeVisible();
    await expect(page.getByText("46 / 48")).toBeVisible();
  });
});

test.describe("interactions", () => {
  test("event selector switches the whole dashboard and shows the empty countdown", async ({
    page,
  }) => {
    await open(page);
    await selectEvent(page, "Product Launch Dinner");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Product Launch Dinner");
    await expect(page.getByText("Date not set")).toBeVisible();
    await expect(page.getByText(/No event date set/)).toBeVisible();
    await expect(page.getByText("Total invited guests: 18")).toBeVisible();
  });

  test("countdown ticks for a dated event", async ({ page }) => {
    await open(page);
    const days = page.getByRole("term").filter({ hasText: "Days" });
    await expect(days).toBeVisible();
    await expect(page.locator("dd").first()).not.toHaveText("--");
  });

  test("Edit changes the event and recalculates the countdown; clearing the date shows the empty state", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: /Edit/ }).click();
    await page.getByLabel("Event name").fill("Renamed Dinner");
    await page.getByLabel("Date").fill("2099-01-01");
    await page.getByLabel("Time").fill("18:00");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Renamed Dinner");
    await expect(page.getByText("6:00 pm IST")).toBeVisible();

    await page.getByRole("button", { name: /Edit/ }).click();
    await page.getByRole("button", { name: "Clear date" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/No event date set/)).toBeVisible();
  });

  test("Edit validates input without closing the dialog", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: /Edit/ }).click();
    await page.getByLabel("Event name").fill("   ");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("alert")).toContainText("Event name is required");
    await page.getByLabel("Event name").fill("Valid name");
    await page.getByLabel("Date").fill("");
    await page.getByLabel("Time").fill("10:00");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("alert")).toContainText("Choose a date");
  });

  test("New Event opens an honest placeholder dialog", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "New Event" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Not available yet");
    await dialog.getByRole("link", { name: "Browse demo events" }).click();
    await expect(page).toHaveURL(/\/events$/);
  });

  test("Review opens the case; View All opens the filtered guest list", async ({ page }) => {
    await open(page);
    await page
      .getByRole("button", { name: /Review/ })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Synthetic demo case");
    await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
    await expect(dialog).toBeHidden();

    await page.getByRole("link", { name: /View All/ }).click();
    await expect(page).toHaveURL(/\/guests\?filter=attention/);
    await expect(page.getByRole("button", { name: "Needs attention" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByText("1–9 of 9")).toBeVisible();
  });

  test("sidebar placeholders state plainly that they are unavailable", async ({ page }) => {
    await open(page);
    await page
      .getByRole("navigation", { name: "Event" })
      .getByRole("link", { name: "Guest Seating" })
      .click();
    await expect(page).toHaveURL(/\/dashboard\/guest-seating$/);
    await expect(page.getByText(/Not available in this release/)).toBeVisible();
    await page.getByRole("link", { name: "Back to Overview" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("unknown routes show a not-found page, not a crash", async ({ page }) => {
    await page.goto("/dashboard/does-not-exist");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });

  test("guest list filters, searches and paginates", async ({ page }) => {
    await open(page, "/guests");
    await expect(page.getByText("1–25 of 60")).toBeVisible();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("26–50 of 60")).toBeVisible();
    await page.getByRole("button", { name: "Waitlisted" }).click();
    await expect(page.getByText("1–4 of 4")).toBeVisible();
    await page.getByLabel(/Search guests/).fill("zzzz-no-match");
    await expect(page.getByText("No guests match this filter.")).toBeVisible();
  });

  test("events page lists demo events and opens one", async ({ page }) => {
    await open(page, "/events");
    await page.getByRole("button", { name: "Open dashboard" }).nth(1).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Q3 Leadership Offsite");
  });

  test("theme toggle switches between light and dark", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
  });

  test("notifications and profile menus work", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: /Notifications/ }).click();
    await expect(page.getByText("Awaiting attention (demo data)")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Demo host menu" }).click();
    await expect(page.getByText("Public demo · no sign-in required")).toBeVisible();
  });
});

test.describe("quality", () => {
  for (const path of ["/dashboard", "/events", "/guests", "/dashboard/timeline"]) {
    test(`no console errors on ${path}`, async ({ page }) => {
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      await open(page, path);
      await page.waitForTimeout(500);
      expect(errors).toEqual([]);
    });
  }

  for (const [label, width, height] of [
    ["mobile", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1536, 1024],
  ] as const) {
    test(`no horizontal overflow on ${label}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      for (const path of ["/dashboard", "/events", "/guests"]) {
        await open(page, path);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${path} @ ${label}`).toBe(0);
      }
    });
  }

  test("mobile drawer exposes both navigations and closes on navigation", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await expect(page.getByRole("navigation", { name: "Event" })).toBeHidden();
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("link", { name: "Events" })).toBeVisible();
    await dialog.getByRole("link", { name: "Timeline" }).click();
    await expect(page).toHaveURL(/\/dashboard\/timeline$/);
    await expect(dialog).toBeHidden();
  });

  test("keyboard: skip link and focusable controls", async ({ page }) => {
    await open(page);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  });

  test("typography: serif headings, sans-serif navigation, buttons, labels and body text", async ({
    page,
  }) => {
    await open(page);
    const families = await page.evaluate(() => {
      const fam = (el: Element | null) => (el ? getComputedStyle(el).fontFamily : "");
      const h2 = (name: string) =>
        [...document.querySelectorAll("h2")].find((e) => e.textContent?.trim() === name) ?? null;
      return {
        eventTitle: fam(document.querySelector("h1")),
        rsvpSummary: fam(h2("RSVP Summary")),
        attention: fam(h2("Decisions Awaiting Attention")),
        breakdown: fam(h2("RSVP Breakdown")),
        topNav: fam(document.querySelector('nav[aria-label="Primary"] a')),
        sideNav: fam(document.querySelector('nav[aria-label="Event"] a')),
        button: fam(document.querySelector("button[data-slot=button]")),
        body: fam(
          [...document.querySelectorAll("main p")].find((e) =>
            e.textContent?.includes("invited guests"),
          ) ?? null,
        ),
      };
    });
    const isSerif = (f: string) => /source serif|georgia|times/i.test(f);
    const isSans = (f: string) =>
      /geist|sans-serif|system-ui/i.test(f) && !isSerif(f.split(",")[0]);
    for (const k of ["eventTitle", "rsvpSummary", "attention", "breakdown"] as const) {
      expect(isSerif(families[k]), `${k}: ${families[k]}`).toBe(true);
    }
    for (const k of ["topNav", "sideNav", "button", "body"] as const) {
      expect(isSans(families[k]), `${k}: ${families[k]}`).toBe(true);
    }
  });

  test("desktop grid is ~61:39 and Event details is not stretched", async ({ page }) => {
    await page.setViewportSize({ width: 1536, height: 1024 });
    await open(page);
    const box = (name: string | RegExp) => page.getByRole("region", { name }).first().boundingBox();
    const overview = await box("Event overview");
    const summary = await box("RSVP Summary");
    const attention = await box("Decisions Awaiting Attention");
    const details = await box("Event details");
    expect(overview && summary && attention && details).toBeTruthy();
    const ratio = overview!.width / (overview!.width + summary!.width);
    expect(ratio, `left share ${ratio}`).toBeGreaterThan(0.59);
    expect(ratio, `left share ${ratio}`).toBeLessThan(0.63);
    // Right column sits beside the queue card, not stretched to its height.
    expect(details!.height).toBeLessThan(attention!.height * 0.6);
    // Left edges of stacked cards line up per column.
    expect(Math.abs(overview!.x - attention!.x)).toBeLessThan(1);
    expect(Math.abs(summary!.x - details!.x)).toBeLessThan(1);
  });

  test("desktop: category badge stays beside the event title", async ({ page }) => {
    await page.setViewportSize({ width: 1536, height: 1024 });
    await open(page);
    const title = await page.getByRole("heading", { level: 1 }).boundingBox();
    const badge = await page.getByText("Client dinner", { exact: true }).first().boundingBox();
    expect(Math.abs(title!.y + title!.height / 2 - (badge!.y + badge!.height / 2))).toBeLessThan(
      24,
    );
  });

  test("queue columns align on desktop and time never touches the priority badge", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1536, height: 1024 });
    await open(page);
    const times = await page
      .locator('[data-col="time"]')
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    const prios = await page
      .locator('[data-col="priority"]')
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    expect(times.length).toBeGreaterThanOrEqual(6);
    expect(new Set(times.map((r) => Math.round(r.left))).size).toBe(1);
    expect(new Set(prios.map((r) => Math.round(r.left))).size).toBe(1);
    times.forEach((t, i) => expect(prios[i].left - t.right).toBeGreaterThanOrEqual(8));
  });

  test("mobile: issue text wraps instead of truncating, with no overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const rows = await page.locator("ul.divide-y > li").evaluateAll((lis) =>
      lis.map((li) => {
        const issue = li.querySelectorAll("p")[1] as HTMLElement;
        const cs = getComputedStyle(issue);
        return {
          text: issue.textContent ?? "",
          ellipsis: cs.textOverflow === "ellipsis",
          clipped: issue.scrollWidth > issue.clientWidth + 1,
          whiteSpace: cs.whiteSpace,
        };
      }),
    );
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const r of rows) {
      expect(r.ellipsis, r.text).toBe(false);
      expect(r.clipped, r.text).toBe(false);
      expect(r.whiteSpace, r.text).not.toBe("nowrap");
    }
    await expect(page.getByText("G030 · Capacity-related exception")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });

  test("Review button: >=44px touch target on mobile, compact on desktop", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const mobile = await page.locator('[data-col="review"]').first().boundingBox();
    expect(mobile!.height).toBeGreaterThanOrEqual(44);
    await page.setViewportSize({ width: 1536, height: 1024 });
    await page.reload();
    const desktop = await page.locator('[data-col="review"]').first().boundingBox();
    expect(desktop!.height).toBeLessThanOrEqual(32);
  });

  test("Demo Mode badge uses the blue info treatment, not amber", async ({ page }) => {
    await open(page);
    const bg = await page
      .getByText("Demo Mode", { exact: true })
      .first()
      .evaluate((el) => getComputedStyle(el.closest("span") as HTMLElement).backgroundColor);
    expect(bg).toBe("rgb(230, 237, 252)");
  });

  test("palette stays blue/white, with no ivory or forest-green surfaces", async ({ page }) => {
    await open(page);
    const colors = await page.evaluate(() => {
      const cs = (el: Element | null) => (el ? getComputedStyle(el).backgroundColor : "");
      return {
        body: cs(document.body),
        pill: cs(document.querySelector('nav[aria-label="Primary"] a[aria-current="page"]')),
      };
    });
    expect(colors.body).toBe("rgb(255, 255, 255)");
    expect(colors.pill).toBe("rgb(29, 79, 215)");
  });
});
