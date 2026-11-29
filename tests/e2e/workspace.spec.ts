import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The redesigned event workspace: workflow navigation, the needs-attention queue, capacity panel, responsive layout, and automated
// accessibility scans (axe-core, WCAG 2.0/2.1 A and AA rules) in each state of the page. Axe finds only a subset of accessibility
// problems; passing it is not a claim of full conformance.

async function sample(page: Page, guests: number, capacity: number) {
  const res = await page.request.get(
    `/api/v1/workbook/sample?guests=${guests}&capacity=${capacity}`,
  );
  return {
    name: "s.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await res.body(),
  };
}
async function fresh(page: Page) {
  await page.goto("/lab");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await page.getByLabel("Workbook file").waitFor();
}
async function activate(page: Page, guests = 6, capacity = 3) {
  await page.getByLabel("Workbook file").setInputFiles(await sample(page, guests, capacity));
  await page.getByText(/Workbook is valid/).waitFor();
  await page.getByRole("button", { name: /Activate event/ }).click();
  await page.getByRole("heading", { name: /Simulated inbox/ }).waitFor();
}
async function reply(page: Page, id: RegExp, text: string) {
  const from = page.getByLabel("From");
  await from.selectOption(
    (await from.locator("option", { hasText: id }).first().getAttribute("value")) as string,
  );
  await page.getByLabel("Reply message").fill(text);
  await page.getByRole("button", { name: /Send simulated reply/ }).click();
  await page.waitForTimeout(300);
}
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

test.describe("event workspace", () => {
  test("workflow navigation reflects the real state and is keyboard reachable", async ({
    page,
  }) => {
    await fresh(page);
    const nav = page.getByRole("navigation", { name: "Event workflow" });
    await expect(nav.getByRole("link", { name: /Import the workbook/ })).toHaveAttribute(
      "aria-current",
      "step",
    );
    await expect(nav.getByText("RSVP inbox")).toBeVisible();
    await expect(nav.getByRole("link", { name: /RSVP inbox/ })).toHaveCount(0); // locked before an event exists
    await activate(page);
    await expect(nav.getByRole("link", { name: /RSVP inbox/ })).toHaveAttribute(
      "aria-current",
      "step",
    );
    await expect(nav.getByRole("link", { name: /Invitations/ })).toBeVisible();
    // keyboard: the first link in the navigation is reachable with Tab and activates with Enter
    await nav.getByRole("link").first().focus();
    await expect(nav.getByRole("link").first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("link").nth(1)).toBeFocused();
  });

  test("the needs-attention queue is built from real replies and can reply as that guest", async ({
    page,
  }) => {
    await fresh(page);
    await activate(page);
    await expect(page.getByText(/Nothing needs attention right now/)).toBeVisible();
    await reply(page, /G0001/, "maybe, not sure yet");
    await reply(page, /G0002/, "Yes, we'll be there");
    const panel = page.locator("#attention");
    await expect(panel.getByText("Replied that they are not sure")).toBeVisible();
    await expect(panel.getByText("Plus-one count is unclear")).toBeVisible();
    await expect(panel.getByText(/Last reply: “maybe, not sure yet”/)).toBeVisible();
    await expect(panel.getByText("2 open")).toBeVisible();
    await panel.getByRole("button", { name: "Reply as this guest" }).first().click();
    await expect(page.getByLabel("From")).toHaveValue(/G0001/);
    await expect(page.getByLabel("Reply message")).toBeFocused();
  });

  test("the capacity panel shows seats, waitlist, VIPs and dietary counts from the event", async ({
    page,
  }) => {
    await fresh(page);
    await activate(page, 8, 3);
    await reply(page, /G0001/, "Yes, party of 3, one of us is vegetarian");
    await reply(page, /G0002/, "Yes");
    const cap = page.locator("#capacity");
    await expect(cap.getByText("3 of 3 seats allocated")).toBeVisible();
    await expect(cap.getByRole("progressbar", { name: "Seats allocated" })).toHaveAttribute(
      "aria-valuenow",
      "3",
    );
    await expect(cap.getByRole("heading", { name: /Waitlist \(1\)/ })).toBeVisible();
    await expect(cap.getByText(/Guest|\w+ \w+ \(G0002\), party of 1/)).toBeVisible();
    await expect(cap.getByText("vegetarian: 1")).toBeVisible();
    await expect(cap.getByRole("heading", { name: /VIPs \(1\)/ })).toBeVisible(); // every 7th guest of the sample is a VIP
  });

  test("honest labelling: simulated email and browser storage are stated on the page", async ({
    page,
  }) => {
    await fresh(page);
    await expect(page.getByText(/simulated email only/)).toBeVisible();
    await expect(page.getByText(/demo persistence, not Supabase/)).toBeVisible();
    await activate(page);
    await expect(page.getByText("Simulated, nothing is sent")).toBeVisible();
  });
});

test.describe("responsive layout", () => {
  for (const [name, size] of [
    ["phone", { width: 375, height: 800 }],
    ["tablet", { width: 768, height: 1024 }],
    ["desktop", { width: 1440, height: 900 }],
  ] as const) {
    test(`no horizontal overflow on ${name}`, async ({ page }) => {
      await page.setViewportSize(size);
      await fresh(page);
      await activate(page);
      await reply(page, /G0001/, "Yes, bringing my wife");
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflow).toBe(false);
    });
  }
});

test.describe("accessibility (axe-core, WCAG 2.x A/AA)", () => {
  test("upload state has no violations", async ({ page }) => {
    await fresh(page);
    expect(await axe(page)).toEqual([]);
  });

  test("active event state has no violations", async ({ page }) => {
    await fresh(page);
    await activate(page, 8, 3);
    await reply(page, /G0001/, "maybe");
    await reply(page, /G0002/, "Yes, party of 3, one of us is vegetarian");
    expect(await axe(page)).toEqual([]);
  });

  test("closed report state has no violations", async ({ page }) => {
    await fresh(page);
    await activate(page, 5, 3);
    await reply(page, /G0001/, "Yes, bringing my wife, she is vegetarian");
    await page.getByRole("button", { name: /Jump past the RSVP window/ }).click();
    await page.getByRole("heading", { name: "Final event report" }).waitFor();
    expect(await axe(page)).toEqual([]);
  });
});
