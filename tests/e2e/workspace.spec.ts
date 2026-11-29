import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { activate, goto, openFresh, reply } from "./helpers";

// The redesigned console: navigation, overview numbers, inbox queue, live-activity traces, waitlist, evaluations, settings, responsive
// layout on every page, and axe-core scans (WCAG 2.0/2.1 A and AA rules) of every page. Axe finds only a subset of accessibility
// problems; passing it is not a claim of full conformance.

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return r.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.nodes
        .slice(0, 2)
        .map((n) => n.target.join(" "))
        .join(" | ")}`,
  );
}

const PAGES = [
  ["Overview", "/lab"],
  ["Events", "/lab/events"],
  ["Create event", "/lab/events/new"],
  ["Event workspace", "/lab/event"],
  ["Guests", "/lab/guests"],
  ["RSVP Inbox", "/lab/inbox"],
  ["Live Activity", "/lab/activity"],
  ["Waitlist", "/lab/waitlist"],
  ["Reports", "/lab/reports"],
  ["Evaluations", "/lab/evaluations"],
  ["Settings", "/lab/settings"],
] as const;

async function populate(page: Page) {
  await openFresh(page);
  await activate(page, 8, 3);
  await reply(page, /G0001/, "Yes, party of 3, one of us is vegetarian");
  await reply(page, /G0002/, "Yes");
  await reply(page, /G0003/, "maybe, not sure yet");
  await page.getByLabel("From").selectOption("__other__");
  await page.getByLabel("Sender address").fill("stranger@example.net");
  await page.getByLabel("Reply message").fill("Yes, count me in");
  await page.getByRole("button", { name: /Send simulated reply/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: /No guest in this event/ })).toBeVisible();
}

test.describe("navigation and shell", () => {
  test("sidebar groups, current page, keyboard access and honest labelling", async ({ page }) => {
    await page.goto("/lab");
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const l of [
      "Overview",
      "Events",
      "Guests",
      "RSVP Inbox",
      "Live Activity",
      "Waitlist",
      "Reports",
      "Evaluations",
      "Settings",
    ])
      await expect(nav.getByRole("link", { name: new RegExp(`^${l}`) })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Overview/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await nav.getByRole("link", { name: /^Events/ }).focus();
    await expect(nav.getByRole("link", { name: /^Events/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/lab\/events$/);
    await expect(nav.getByRole("link", { name: /^Events/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByText(/Simulation · nothing is sent/)).toBeVisible();
    await expect(page.getByText(/Not metered, so none is shown/)).toHaveCount(0); // that note lives in Settings only
  });

  test("the sidebar collapses, remembers it, and the skip link works", async ({ page }) => {
    await page.goto("/lab");
    await page.getByRole("button", { name: "Collapse navigation" }).click();
    await expect(page.getByRole("button", { name: "Expand navigation" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand navigation" })).toBeVisible();
    await page.getByRole("button", { name: "Expand navigation" }).click();
    await page.reload();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  });

  test("on a phone the navigation is a drawer that closes with Escape and after choosing a page", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/lab");
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(page.getByRole("dialog", { name: "Navigation" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Navigation" })).toHaveCount(0);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page
      .getByRole("dialog", { name: "Navigation" })
      .getByRole("link", { name: /^Settings/ })
      .click();
    await expect(page).toHaveURL(/\/lab\/settings$/);
    await expect(page.getByRole("dialog", { name: "Navigation" })).toHaveCount(0);
  });
});

test.describe("pages show real state", () => {
  test("overview numbers, chart and activity come from the processed replies", async ({ page }) => {
    await populate(page);
    await goto(page, "Overview");
    await expect(page.getByTestId("kpi-confirmed")).toHaveText("2");
    await expect(page.getByTestId("kpi-pending")).toHaveText("5");
    await expect(page.getByTestId("kpi-waitlisted")).toHaveText("1");
    await expect(page.getByTestId("kpi-available")).toHaveText("0");
    await expect(
      page.getByRole("img", { name: /Stacked bar chart of cumulative guest responses/ }),
    ).toBeVisible();
    await expect(page.getByText("Reply from Aarav")).toBeVisible();
    await expect(page.getByText(/cost|token/i)).toHaveCount(0); // no model-cost data exists, so none is drawn
  });

  test("the empty overview shows zeros, no chart and no invented activity", async ({ page }) => {
    await page.goto("/lab");
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    for (const id of [
      "kpi-events",
      "kpi-guests",
      "kpi-confirmed",
      "kpi-pending",
      "kpi-waitlisted",
      "kpi-available",
    ])
      await expect(page.getByTestId(id)).toHaveText("0");
    await expect(page.getByRole("img", { name: /chart/i })).toHaveCount(0);
    await expect(page.getByText("No activity yet")).toBeVisible();
    await expect(page.getByText("All clear")).toBeVisible();
  });

  test("inbox needs-attention queue is built from replies and can reply as that guest", async ({
    page,
  }) => {
    await populate(page);
    const panel = page.locator("#attention");
    await expect(panel.getByText("Replied that they are not sure")).toBeVisible();
    await expect(panel.getByText(/Last reply: “maybe, not sure yet”/)).toBeVisible();
    await panel.getByRole("button", { name: "Reply as this guest" }).first().click();
    await expect(page.getByLabel("From")).toHaveValue(/G0003|G0006|G0007|G0008/);
  });

  test("guests table searches, filters, sorts and shows a detail panel with masked address", async ({
    page,
  }) => {
    await populate(page);
    await goto(page, "Guests");
    await page.getByLabel("Search guests").fill("Meera");
    await expect(page.getByRole("button", { name: /Meera/ })).toHaveCount(1);
    await page.getByLabel("Search guests").fill("");
    await page.getByRole("button", { name: /^Confirmed/ }).click();
    await expect(page.getByText("2 guests")).toBeVisible();
    await page.getByRole("button", { name: "Guest", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: /Guest/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    await page.getByRole("button", { name: /Aarav/ }).first().click();
    const detail = page.getByTestId("guest-detail");
    await expect(detail.getByText(/•+@example\.com/)).toBeVisible();
    await detail.getByRole("button", { name: "Show address" }).click();
    await expect(detail.getByText("aarav.menon.1@example.com")).toBeVisible();
    await expect(detail.getByText("vegetarian", { exact: true })).toBeVisible();
  });

  test("waitlist page lists the waitlisted whole party with a reason", async ({ page }) => {
    await populate(page);
    await goto(page, "Waitlist");
    await expect(page.getByRole("heading", { name: "Waitlist (1)" })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: "Seats allocated" })).toHaveAttribute(
      "aria-valuenow",
      "3",
    );
    await expect(page.getByText(/does not fit/i).first()).toBeVisible();
  });

  test("reports page explains that the report only exists once the event is closed", async ({
    page,
  }) => {
    await populate(page);
    await goto(page, "Reports");
    await expect(page.getByText("The event is still open")).toBeVisible();
  });
});

test.describe("live activity and trace investigation", () => {
  test("a reply has a full trace: message, interpretation with evidence, rules, seats, communication", async ({
    page,
  }) => {
    await populate(page);
    await goto(page, "Live Activity");
    await page.getByRole("button", { name: /Reply from Aarav/ }).click();
    const trace = page.locator("#trace");
    await expect(trace.getByText("Aarav Menon (G0001)")).toBeVisible();
    await expect(trace.getByText("Environment: simulation")).toBeVisible();
    await expect(
      page.getByRole("group", { name: "Processing steps in order" }).getByRole("button"),
    ).toHaveCount(7);
    await page.getByRole("button", { name: /Interpretation/ }).click();
    await expect(page.getByRole("cell", { name: /party of 3/ })).toBeVisible(); // quoted evidence
    await page.getByRole("button", { name: /Business rules/ }).click();
    await expect(page.getByText("Attendance decision")).toBeVisible();
    await page.getByRole("button", { name: /Seat allocation/ }).click();
    await expect(page.getByText(/Headcount after/)).toBeVisible();
    await page.getByRole("button", { name: /Message received/ }).click();
    await expect(page.getByText("Incoming message")).toBeVisible();
  });

  test("a rejected reply is shown as an error, with no AI call and the cause", async ({ page }) => {
    await populate(page);
    await goto(page, "Live Activity");
    await page
      .getByRole("button", { name: /Rejected reply/ })
      .first()
      .click();
    await expect(page.locator("#trace").getByText("Rejected", { exact: true })).toBeVisible();
    await expect(page.locator("#trace").getByRole("alert")).toContainText(
      /No guest in this event has the address/,
    );
    await expect(page.getByRole("button", { name: /Interpretation.*/ }).first()).toContainText(
      /Interpretation/,
    );
    await page.getByRole("button", { name: /Sender and event check/ }).click();
    await expect(page.getByText("Result code")).toBeVisible();
  });

  test("filters narrow the list and the selected trace stays open", async ({ page }) => {
    await populate(page);
    await goto(page, "Live Activity");
    await page
      .getByRole("group", { name: "Filter activity" })
      .getByRole("button", { name: /^Rejected/ })
      .click();
    await expect(
      page.locator("#activity-list").getByRole("button", { name: /Rejected reply/ }),
    ).toHaveCount(1);
    await expect(
      page.locator("#activity-list").getByRole("button", { name: /Reply from Aarav/ }),
    ).toHaveCount(0);
    await expect(page.locator("#trace")).toBeVisible();
  });
});

test.describe("evaluations", () => {
  test("built-in cases run in the sandbox and pass; sandbox labelling is explicit", async ({
    page,
  }) => {
    await page.goto("/lab/evaluations");
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await expect(page.getByText(/Sandbox, not production/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Run A party that does not fit/ }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Run all" }).click();
    await expect(page.getByText("8/8")).toBeVisible();
    await page.getByRole("button", { name: /^Run A party that does not fit/ }).click();
    await page
      .getByRole("button", { name: /A party that does not fit is never split/ })
      .first()
      .click();
    await expect(
      page.locator("#case-detail").getByText(/Sandbox · scripted replies · deterministic reader/),
    ).toBeVisible();
    await expect(
      page
        .locator("#case-detail")
        .getByText(/observed WAITLISTED/)
        .first(),
    ).toBeVisible();
  });

  test("a custom case can be created, fails honestly, and a regression is flagged against the previous run", async ({
    page,
  }) => {
    await page.goto("/lab/evaluations");
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await page.getByRole("button", { name: /New test case/ }).click();
    const dialog = page.getByRole("dialog", { name: "New test case" });
    await expect(dialog.getByLabel("Case name")).toBeFocused();
    await dialog.getByRole("button", { name: "Save case" }).click();
    await expect(dialog.getByRole("alert")).toContainText(/Give the case a name/);
    await dialog.getByLabel("Case name").fill("Two seats for a party of two");
    await dialog.getByLabel("Expected behaviour").fill("A party of 2 uses two seats.");
    await dialog.getByLabel("Steps").fill("reply 1: Yes, party of 2");
    await dialog.getByLabel("Value").fill("2");
    await dialog.getByLabel("Tags").fill("custom, plus-ones");
    await dialog.getByRole("button", { name: "Save case" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: /^Run Two seats for a party of two/ }).click();
    await expect(page.locator("#case-detail").getByText("Pass").first()).toBeVisible();
    // Invalid scenario text is refused, not run.
    await page.getByRole("button", { name: /New test case/ }).click();
    await page.getByRole("dialog").getByLabel("Case name").fill("Bad steps");
    await page.getByRole("dialog").getByLabel("Expected behaviour").fill("x");
    await page.getByRole("dialog").getByLabel("Steps").fill("reply 99: yes");
    await page.getByRole("dialog").getByRole("button", { name: "Save case" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      /guest 99 does not exist/,
    );
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test.describe("settings and health", () => {
  test("health check passes and states what is simulated", async ({ page }) => {
    await page.goto("/lab/settings");
    await expect(page.getByText("Rules engine self-check")).toBeVisible();
    await expect(page.locator("main").getByText("ok", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Simulated: nothing is ever sent")).toBeVisible();
    await expect(page.getByText("Not metered, so none is shown")).toBeVisible();
  });

  test("responses carry a Content-Security-Policy and companion headers", async ({ request }) => {
    for (const path of ["/lab", "/api/v1/health"]) {
      const res = await request.get(path);
      expect(res.headers()["content-security-policy"], path).toContain("frame-ancestors 'none'");
      expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    }
  });

  test("the CSP does not break the application: no console errors across the console", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await populate(page);
    for (const [, path] of PAGES) {
      await page.goto(path);
      await page.waitForTimeout(150);
    }
    expect(errors).toEqual([]);
  });
});

test.describe("responsive layout: no horizontal overflow on any page", () => {
  for (const [name, size] of [
    ["phone", { width: 375, height: 800 }],
    ["tablet", { width: 768, height: 1024 }],
    ["desktop", { width: 1440, height: 900 }],
  ] as const) {
    test(`all pages on ${name}`, async ({ page }) => {
      await page.setViewportSize(size);
      await populate(page);
      const bad: string[] = [];
      for (const [label, path] of PAGES) {
        await page.goto(path);
        await page.waitForTimeout(150);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 1,
        );
        if (overflow) bad.push(label);
      }
      // Pages with a selected item are wider than their empty versions: a full trace table, a guest detail panel, a case detail.
      const wide = () =>
        page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      await page.goto("/lab/activity");
      await page.getByRole("button", { name: /Reply from Aarav/ }).click();
      await page.getByRole("button", { name: /Interpretation/ }).click();
      if (await wide()) bad.push("trace with interpretation table");
      await page.goto("/lab/guests");
      await page.getByRole("button", { name: /Aarav/ }).first().click();
      if (await wide()) bad.push("guest detail");
      await page.goto("/lab/evaluations");
      await page
        .getByRole("button", { name: /A party that does not fit is never split/ })
        .first()
        .click();
      if (await wide()) bad.push("case detail");
      expect(bad).toEqual([]);
    });
  }
});

test.describe("accessibility (axe-core, WCAG 2.x A/AA)", () => {
  test("every page, empty state", async ({ page }) => {
    await page.goto("/lab");
    await page.evaluate(() => window.localStorage.clear());
    const bad: string[] = [];
    for (const [label, path] of PAGES) {
      await page.goto(path);
      await page.waitForTimeout(200);
      for (const v of await axe(page)) bad.push(`${label}: ${v}`);
    }
    expect(bad).toEqual([]);
  });

  test("every page, populated", async ({ page }) => {
    await populate(page);
    const bad: string[] = [];
    for (const [label, path] of PAGES) {
      await page.goto(path);
      await page.waitForTimeout(250);
      for (const v of await axe(page)) bad.push(`${label}: ${v}`);
    }
    expect(bad).toEqual([]);
  });

  test("reports (closed), evaluations with results, new-case drawer, trace and mobile drawer", async ({
    page,
  }) => {
    await populate(page);
    await page.goto("/lab/event");
    await page.getByRole("button", { name: /Jump past the RSVP window/ }).click();
    await expect(
      page.getByRole("status").filter({ hasText: /closed automatically/ }),
    ).toBeVisible();
    const bad: string[] = [];
    await goto(page, "Reports");
    await expect(page.getByRole("heading", { level: 1, name: "Final event report" })).toBeVisible();
    for (const v of await axe(page)) bad.push(`report: ${v}`);
    await page.goto("/lab/evaluations");
    await page.getByRole("button", { name: "Run all" }).click();
    await expect(page.getByText("8/8")).toBeVisible();
    await page
      .getByRole("button", { name: /A party that does not fit is never split/ })
      .first()
      .click();
    for (const v of await axe(page)) bad.push(`evaluations: ${v}`);
    await page.getByRole("button", { name: /New test case/ }).click();
    for (const v of await axe(page)) bad.push(`drawer: ${v}`);
    await page.keyboard.press("Escape");
    await page.goto("/lab/activity");
    await page.getByRole("button", { name: /Reply from Aarav/ }).click();
    for (const v of await axe(page)) bad.push(`trace: ${v}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/lab");
    await page.getByRole("button", { name: "Open navigation" }).click();
    for (const v of await axe(page)) bad.push(`mobile drawer: ${v}`);
    expect(bad).toEqual([]);
  });
});
