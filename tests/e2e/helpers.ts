import { expect, type Page } from "@playwright/test";

export async function sampleWorkbook(page: Page, guests: number, capacity?: number) {
  const res = await page.request.get(
    `/api/v1/workbook/sample?guests=${guests}${capacity ? `&capacity=${capacity}` : ""}`,
  );
  expect(res.status()).toBe(200);
  return {
    name: `sample-${guests}.xlsx`,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await res.body(),
  };
}

/** Opens the Create event page with empty browser storage. */
export async function openFresh(page: Page) {
  await page.goto("/lab/events/new");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.getByLabel("Workbook file")).toBeVisible();
}

export async function upload(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.getByLabel("Workbook file").setInputFiles(file);
}

/** Imports a synthetic workbook and activates it; ends on the event workspace. */
export async function activate(page: Page, guests = 6, capacity = 3) {
  await upload(page, await sampleWorkbook(page, guests, capacity));
  await expect(page.getByText(/Workbook is valid/)).toBeVisible();
  await page.getByRole("button", { name: /Activate event/ }).click();
  await expect(page).toHaveURL(/\/lab\/event$/);
  await expect(
    page.getByRole("heading", { level: 1, name: /Synthetic Demo Dinner/ }),
  ).toBeVisible();
}

const PATHS: Record<string, string> = {
  Overview: "/lab",
  Events: "/lab/events",
  Guests: "/lab/guests",
  "RSVP Inbox": "/lab/inbox",
  "Live Activity": "/lab/activity",
  Waitlist: "/lab/waitlist",
  Reports: "/lab/reports",
  Evaluations: "/lab/evaluations",
  Settings: "/lab/settings",
};

/** Opens a console page through the sidebar on wide screens; on narrow screens (drawer navigation) by address. */
export async function goto(page: Page, label: string) {
  const nav = page.getByRole("navigation", { name: "Main" });
  if (await nav.isVisible()) await nav.getByRole("link", { name: new RegExp(`^${label}`) }).click();
  else await page.goto(PATHS[label]);
  await expect(page).toHaveURL(new RegExp(`${PATHS[label]}$`));
}

export async function reply(page: Page, guestLabel: RegExp, text: string) {
  if (!/\/lab\/inbox$/.test(page.url())) await goto(page, "RSVP Inbox");
  const from = page.getByLabel("From");
  const value = await from.locator("option", { hasText: guestLabel }).first().getAttribute("value");
  await from.selectOption(value as string);
  await page.getByLabel("Reply message").fill(text);
  await page.getByRole("button", { name: /Send simulated reply/ }).click();
  await expect(page.getByRole("button", { name: /Send simulated reply/ })).toBeEnabled();
}
