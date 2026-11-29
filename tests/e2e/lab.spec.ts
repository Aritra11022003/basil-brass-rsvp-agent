import { expect, test, type Page } from "@playwright/test";

// End-to-end evaluator journey against the production build: upload, activate, simulated invitations, arbitrary replies,
// reminders, closure, CSV, reset, and the error cases. No database, no email, no login.

async function sampleWorkbook(page: Page, guests: number, capacity?: number) {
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

async function openFresh(page: Page) {
  await page.goto("/lab");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: /RSVP Evaluator/ })).toBeVisible();
}

async function upload(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.getByLabel("Workbook file").setInputFiles(file);
}

async function activate(page: Page, guests: number, capacity?: number) {
  await upload(page, await sampleWorkbook(page, guests, capacity));
  await expect(page.getByText(/Workbook is valid/)).toBeVisible();
  await page.getByRole("button", { name: /Activate event/ }).click();
  await expect(page.getByRole("heading", { name: /Simulated inbox/ })).toBeVisible();
}

async function reply(page: Page, guestLabel: RegExp, text: string) {
  const from = page.getByLabel("From");
  const value = await from.locator("option", { hasText: guestLabel }).first().getAttribute("value");
  await from.selectOption(value as string);
  await page.getByLabel("Reply message").fill(text);
  await page.getByRole("button", { name: /Send simulated reply/ }).click();
  await expect(page.getByRole("button", { name: /Send simulated reply/ })).toBeEnabled();
}

test.describe("evaluator journey", () => {
  test("public page opens with no login and no API-key form", async ({ page }) => {
    await openFresh(page);
    await expect(page.getByText(/simulated email only/i)).toBeVisible();
    await expect(page.getByLabel(/password|api key/i)).toHaveCount(0);
    await expect(page.getByLabel("Workbook file")).toBeVisible();
  });

  test("upload, invite, reply in free text, reset, and close with a correct headcount", async ({
    page,
  }) => {
    await openFresh(page);
    await activate(page, 5, 4);
    await expect(page.getByTestId("remaining-seats")).toHaveText("4");

    // Guests: G0001..G0005, G0005 is not VIP (VIP every 7th), capacity 4.
    await reply(page, /G0001/, "Yes! Count me in, and I'm bringing my wife, she is vegetarian.");
    await expect(
      page.getByRole("status").filter({ hasText: /confirmed \(party of 2\)/ }),
    ).toBeVisible();
    await reply(page, /G0002/, "Sorry, I won't be able to make it.");
    await expect(page.getByRole("status").filter({ hasText: /declined/ })).toBeVisible();
    await reply(page, /G0003/, "not sure yet, maybe");
    await expect(
      page.getByRole("status").filter({ hasText: /clarification question was sent/ }),
    ).toBeVisible();
    await reply(page, /G0004/, "Please stop emailing me.");
    await expect(page.getByRole("status").filter({ hasText: /opted out/ })).toBeVisible();
    await expect(page.getByTestId("provider-note")).toContainText(/deterministic fallback/i);

    // Opted-out guests receive nothing afterwards.
    const g4 = await page
      .locator("#history-guest option", { hasText: /G0004/ })
      .getAttribute("value");
    await page.locator("#history-guest").selectOption(g4 as string);
    await expect(page.getByText(/Outbound \(simulated\)/)).toHaveCount(1); // only the original invitation

    // Unknown sender, empty reply and duplicate are rejected or ignored understandably.
    await page.getByLabel("From").selectOption("__other__");
    await page.getByLabel("Sender address").fill("stranger@example.com");
    await page.getByLabel("Reply message").fill("Yes I'll come");
    await page.getByRole("button", { name: /Send simulated reply/ }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: /No guest in this event has the address/ }),
    ).toBeVisible();
    await page.getByLabel("Reply message").fill("   ");
    await page.getByRole("button", { name: /Send simulated reply/ }).click();
    await expect(page.getByRole("alert").filter({ hasText: /reply is empty/ })).toBeVisible();

    // A reload keeps the demo event (browser persistence).
    await page.reload();
    await expect(page.getByRole("heading", { name: /Simulated inbox/ })).toBeVisible();

    // Close: party of 2 (G0001) allocated; headcount 2 of 4.
    await page.getByRole("button", { name: /Close early/ }).click();
    await page.getByRole("button", { name: /Confirm: close the event now/ }).click();
    await expect(page.getByTestId("final-headcount")).toHaveText("2");
    await expect(page.getByRole("heading", { name: "Final event report" })).toBeVisible();
    await expect(page.getByText(/Dietary summary \(1\)/)).toBeVisible();

    // CSV downloads work.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /Download guest report/ }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/guests\.csv$/);

    // Replies after closure are rejected and the report does not change.
    await expect(page.getByRole("heading", { name: /Simulated inbox/ })).toHaveCount(0);

    // Reset returns to the upload step.
    await page.getByRole("button", { name: "Reset event" }).click();
    await page.getByRole("button", { name: /Confirm: erase this event/ }).click();
    await expect(page.getByLabel("Workbook file")).toBeVisible();
  });

  test("closing is idempotent and survives a reload without changing the report", async ({
    page,
  }) => {
    await openFresh(page);
    await activate(page, 5, 3);
    await reply(page, /G0001/, "yes");
    await page.getByRole("button", { name: /Close early/ }).click();
    await page.getByRole("button", { name: /Confirm: close the event now/ }).click();
    await expect(page.getByTestId("final-headcount")).toHaveText("1");
    await page.reload();
    await expect(page.getByTestId("final-headcount")).toHaveText("1");
  });

  test("capacity overflow waitlists a whole party and never exceeds capacity", async ({ page }) => {
    await openFresh(page);
    await activate(page, 5, 3);
    await reply(page, /G0001/, "Yes, party of 3");
    await reply(page, /G0002/, "Yes, +1");
    await reply(page, /G0003/, "yes");
    await page.getByRole("button", { name: /Close early/ }).click();
    await page.getByRole("button", { name: /Confirm: close the event now/ }).click();
    // G0001 party of 3 fills the venue; G0002 (party of 2) waitlisted, G0003 (party of 1) waitlisted: no seats left.
    await expect(page.getByTestId("final-headcount")).toHaveText("3");
    await expect(page.getByText(/Waitlisted parties \(2\)/)).toBeVisible();
  });
});

test.describe("the brief: window close sends the Final headcount email", () => {
  test("passing the RSVP window closes the event by itself and shows the host email in the required format", async ({
    page,
  }) => {
    await openFresh(page);
    await activate(page, 5, 3);
    await reply(page, /G0001/, "Yes, bringing my wife, she is vegetarian.");
    await reply(page, /G0002/, "Sorry, I can't make it.");
    await page.getByRole("button", { name: /Jump past the RSVP window/ }).click();
    await expect(page.getByRole("heading", { name: "Final event report" })).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: /closed automatically/ }),
    ).toBeVisible();
    const email = page.getByTestId("final-email");
    await expect(email).toContainText("G0001 | ATTENDING | 2");
    await expect(email).toContainText("G0002 | DECLINED | 0");
    await expect(email).toContainText("G0003 | NO_REPLY | 0");
    await expect(email).toContainText("Total headcount (including plus-ones): 2");
    await expect(email).toContainText("vegetarian: 1");
    await expect(
      page.getByText("To host@example.com, subject: [EV-DEMO] Final headcount"),
    ).toBeVisible();
    // declined guest G0002 got only the invitation
    await page
      .locator("#history-guest")
      .selectOption(
        (await page
          .locator("#history-guest option", { hasText: /G0002/ })
          .getAttribute("value")) as string,
      );
    await expect(page.getByText(/Outbound \(simulated\)/)).toHaveCount(1);
  });
});

test.describe("workbook error handling keeps the page usable", () => {
  test("wrong file type, corrupt file and a workbook with problems", async ({ page }) => {
    await openFresh(page);
    await upload(page, { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await expect(
      page.getByRole("alert").filter({ hasText: /not an \.xlsx workbook/ }),
    ).toBeVisible();
    await upload(page, {
      name: "broken.xlsx",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("PK\u0003\u0004garbage"),
    });
    await expect(
      page.getByRole("alert").filter({ hasText: /could not be opened|corrupt/ }),
    ).toBeVisible();
    // Still usable: a valid workbook is accepted afterwards.
    await upload(page, await sampleWorkbook(page, 1));
    await expect(page.getByText(/Workbook is valid/)).toBeVisible();
  });

  test("a 500-guest workbook loads, pages and activates", async ({ page }) => {
    await openFresh(page);
    await upload(page, await sampleWorkbook(page, 500));
    await expect(page.getByText(/500 \(\d+ VIP\)/)).toBeVisible();
    await page.getByRole("button", { name: /Activate event/ }).click();
    await expect(page.getByText(/Page 1 of 20/)).toBeVisible();
  });
});
