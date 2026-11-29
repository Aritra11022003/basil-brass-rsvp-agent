import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { goto, openFresh, upload } from "./helpers";

// Browser-level adversarial scenarios (plan, category G and the end-to-end subset of A to F): a custom workbook is built in the test, uploaded through the
// real page, and driven through the real interface. Every test also records browser console errors and failed requests and fails if there are any
// (except a request the test aborts on purpose).

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function book(
  opts: {
    capacity?: number;
    guests?: Array<[string, string, string, string]>;
    skip?: "Guests" | "Event";
  } = {},
) {
  const wb = new ExcelJS.Workbook();
  if (opts.skip !== "Guests") {
    const g = wb.addWorksheet("Guests");
    g.addRow(["guest_id", "name", "email", "vip"]);
    for (const r of opts.guests ?? [
      ["G001", "Asha Rao", "asha@example.com", "No"],
      ["G002", "Bimal Sen", "bimal@example.com", "No"],
      ["G003", "Chitra Iyer", "chitra@example.com", "Yes"],
      ["G004", "Dev Patel", "dev@example.com", "No"],
      ["G005", "Esha Nair", "esha@example.com", "No"],
      ["G006", "Farid Khan", "farid@example.com", "Yes"],
    ])
      g.addRow(r);
  }
  if (opts.skip !== "Event") {
    const e = wb.addWorksheet("Event");
    e.addRow([
      "event_id",
      "event_name",
      "venue_capacity",
      "host_email",
      "reminder_gap_minutes",
      "rsvp_window_minutes",
    ]);
    e.addRow(["EV-77", "Adversarial Gala", opts.capacity ?? 4, "host@example.com", 30, 120]);
  }
  return {
    name: "adversarial.xlsx",
    mimeType: XLSX,
    buffer: Buffer.from(await wb.xlsx.writeBuffer()),
  };
}

function watch(page: Page, allow: RegExp[] = []) {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on(
    "requestfailed",
    // A request cancelled because the page navigated away (Next prefetches, the reader-info call) ends as net::ERR_ABORTED: not a failure.
    (r) =>
      r.failure()?.errorText !== "net::ERR_ABORTED" &&
      !allow.some((a) => a.test(r.url())) &&
      problems.push(`failed: ${r.url()} ${r.failure()?.errorText}`),
  );
  page.on(
    "response",
    (r) =>
      r.status() >= 400 &&
      !allow.some((a) => a.test(r.url())) &&
      problems.push(`${r.status()}: ${r.url()}`),
  );
  return problems;
}

async function send(page: Page, who: string, text: string) {
  const from = page.getByLabel("From");
  const value = await from.locator("option", { hasText: who }).first().getAttribute("value");
  await from.selectOption(value as string);
  await page.getByLabel("Reply message").fill(text);
  await page.getByRole("button", { name: /Send simulated reply/ }).click();
  await expect(page.getByRole("button", { name: /Send simulated reply/ })).toBeEnabled();
}
async function activate(page: Page, file: Awaited<ReturnType<typeof book>>) {
  await openFresh(page);
  await upload(page, file);
  await expect(page.getByText(/Workbook is valid/)).toBeVisible();
  await page.getByRole("button", { name: /Activate event/ }).click();
  await expect(page).toHaveURL(/\/lab\/event$/);
}

test("an invalid workbook is explained, and nothing can be activated", async ({ page }) => {
  const problems = watch(page, [/\/api\/v1\/workbook\/parse/]);
  await openFresh(page);
  await upload(page, await book({ skip: "Event" }));
  await expect(page.getByRole("alert").filter({ hasText: /event/i }).first()).toBeVisible();
  await expect(page.getByTestId("nothing-sent")).toContainText(
    /No invitation or email was sent to any guest/,
  );
  expect(await page.locator("main").innerText()).not.toMatch(/row \d+: row \d+/i); // no duplicated "Row N:" prefix
  await expect(page.getByRole("button", { name: /Activate event/ })).toHaveCount(0);
  await upload(page, await book({ guests: [["G001", "No Email", "", "No"]] }));
  await expect(page.getByRole("alert").filter({ hasText: /email/i }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Activate event/ })).toHaveCount(0);
  await upload(page, { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByRole("alert").filter({ hasText: /xlsx/i }).first()).toBeVisible();
  await page.goto("/lab/inbox");
  await expect(page.getByText("No event is loaded")).toBeVisible(); // nothing was invited
  expect(problems.filter((p) => !/422|400|415/.test(p))).toEqual([]);
});

test("VIP priority, plus-one, ambiguity, opt-out, capacity overflow, waitlist, closure, report and CSV, through the interface", async ({
  page,
}) => {
  const problems = watch(page);
  await activate(page, await book({ capacity: 4 }));
  await goto(page, "RSVP Inbox");
  await send(page, "Asha Rao", "Yes, bringing 2 guests."); // G001: party of 3
  await send(page, "Bimal Sen", "Yes"); // G002: would make 4 in reply order
  await send(page, "Chitra Iyer", "Yes"); // G003 VIP replies third: seated first, pushing G002 out
  await send(page, "Dev Patel", "Please stop emailing me");
  await send(page, "Esha Nair", "maybe");
  await expect(
    page.getByText(/One clarification question was sent|clarification/i).first(),
  ).toBeVisible();
  await page.goto("/lab/waitlist");
  await expect(page.getByRole("heading", { name: "Waitlist (1)" })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Seats allocated" })).toHaveAttribute(
    "aria-valuenow",
    "4",
  );
  await page.goto("/lab/event");
  await page.getByRole("button", { name: /Jump past the RSVP window/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /closed automatically/ })).toBeVisible();
  await goto(page, "Reports");
  const email = page.getByTestId("final-email");
  for (const line of [
    "G001 | ATTENDING | 3",
    "G002 | WAITLISTED | 0",
    "G003 | ATTENDING | 1",
    "G004 | DECLINED | 0",
    "G005 | DECLINED | 0",
    "G006 | NO_REPLY | 0",
    "Total headcount (including plus-ones): 4",
  ])
    await expect(email).toContainText(line);
  await expect(page.getByText(/\[EV-77\] Final headcount/)).toBeVisible();
  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Download guest report/ }).click(),
  ]);
  const text = readFileSync((await csv.path())!, "utf8");
  expect(csv.suggestedFilename()).toBe("EV-77-guests.csv");
  expect(text.trim().split("\n")).toHaveLength(7);
  expect(text).toMatch(/G001[^\n]*ATTENDING/);
  expect(text).toMatch(/G002[^\n]*WAITLISTED/);
  await goto(page, "RSVP Inbox");
  await page.getByRole("button", { name: /^Outbound/ }).click();
  await expect(page.getByText("[EV-77] ESCALATION [G006]")).toHaveCount(1); // VIP G006 never replied
  expect(problems).toEqual([]);
});

test("repeated clicks do not duplicate anything", async ({ page }) => {
  const problems = watch(page);
  await openFresh(page);
  await upload(page, await book());
  await expect(page.getByText(/Workbook is valid/)).toBeVisible();
  const activateBtn = page.getByRole("button", { name: /Activate event/ });
  await activateBtn.dblclick();
  await expect(page).toHaveURL(/\/lab\/event$/);
  await goto(page, "RSVP Inbox");
  await page.getByRole("button", { name: /^Outbound/ }).click();
  await expect(page.getByRole("button", { name: /^Outbound 6/ })).toBeVisible(); // six invitations, once each
  await page.getByLabel("From").selectOption({ index: 0 });
  await page.getByLabel("Reply message").fill("Yes, bringing my wife");
  const sendBtn = page.getByRole("button", { name: /Send simulated reply/ });
  await sendBtn.dblclick();
  await expect(sendBtn).toBeEnabled();
  await goto(page, "Guests");
  await page
    .getByRole("button", { name: /Asha Rao/ })
    .first()
    .click();
  await expect(page.getByTestId("guest-detail").getByText("Inbound").first()).toBeVisible();
  await expect(page.getByTestId("guest-detail").getByText("Inbound")).toHaveCount(1);
  expect(problems).toEqual([]);
});

test("if the interpretation service is unreachable the reply is still processed and says which reader was used", async ({
  page,
}) => {
  const problems = watch(page, [/\/api\/v1\/interpret/]);
  await page.route("**/api/v1/interpret", (route) => route.abort());
  await activate(page, await book({ capacity: 10 }));
  await goto(page, "RSVP Inbox");
  await send(page, "Asha Rao", "Yes, bringing 2 guests");
  await expect(
    page.getByRole("status").filter({ hasText: /confirmed \(party of 3\)/ }),
  ).toBeVisible();
  await expect(page.getByTestId("provider-note")).toContainText(
    /unreachable|deterministic fallback/i,
  );
  // the only noise allowed is the browser's own note about the request this test aborted on purpose
  expect(problems.filter((p) => !/interpret|ERR_FAILED/.test(p))).toEqual([]);
});

test("refresh and navigation keep the event and its history", async ({ page }) => {
  const problems = watch(page);
  await activate(page, await book({ capacity: 10 }));
  await goto(page, "RSVP Inbox");
  await send(page, "Asha Rao", "Yes");
  await page.reload();
  await expect(page.getByRole("button", { name: /^Inbound 1/ })).toBeVisible(); // the reply survived the refresh
  await page.goBack();
  await page.goForward();
  await goto(page, "Guests");
  await expect(page.getByRole("heading", { name: "6 guests" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "6 guests" })).toBeVisible();
  await page.goto("/lab/reports");
  await expect(page.getByText("The event is still open")).toBeVisible();
  expect(problems).toEqual([]);
});

test("mobile: the same flow works on a phone, with no overflow and no accessibility violations", async ({
  page,
}) => {
  const problems = watch(page);
  await page.setViewportSize({ width: 375, height: 800 });
  await activate(page, await book({ capacity: 4 }));
  await goto(page, "RSVP Inbox");
  await send(page, "Asha Rao", "Yes, I'll bring two friends too");
  await send(page, "Chitra Iyer", "Yes");
  for (const path of ["/lab/inbox", "/lab/guests", "/lab/waitlist", "/lab/event"]) {
    await page.goto(path);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      path,
    ).toBe(false);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      axe.violations.map((v) => `${path}: ${v.id}`),
      path,
    ).toEqual([]);
  }
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("dialog", { name: "Navigation" })).toBeVisible();
  expect(problems).toEqual([]);
});
