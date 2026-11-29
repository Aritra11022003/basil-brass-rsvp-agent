import { expect, test } from "./fixtures";
import { activate, goto, openFresh, reply, sampleWorkbook, upload } from "./helpers";

// End-to-end evaluator journey against the production build, through the redesigned console: import, activate, simulated invitations,
// arbitrary replies, reminders, closure, report, CSV, reset and the error cases. No database, no email, no login.

test.describe("evaluator journey", () => {
  test("first visit: empty dashboard, a Create event action, and the workbook import through the event workflow", async ({
    page,
  }) => {
    await page.goto("/lab");
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    for (const id of [
      "kpi-events",
      "kpi-guests",
      "kpi-confirmed",
      "kpi-pending",
      "kpi-waitlisted",
      "kpi-available",
    ])
      await expect(page.getByTestId(id)).toHaveText("0");
    await expect(page.getByText(/Simulation · nothing is sent/)).toBeVisible();
    await expect(page.getByLabel("Workbook file")).toHaveCount(0); // import is not the landing screen
    await page.getByRole("link", { name: "Create event" }).first().click();
    await expect(page).toHaveURL(/\/lab\/events\/new$/);
    await expect(page.getByRole("heading", { level: 1, name: "Create event" })).toBeVisible();
    await expect(page.getByLabel("Workbook file")).toBeVisible();
  });

  test("upload, invite, reply in free text, inspect, close with a correct headcount, export, reset", async ({
    page,
  }) => {
    await openFresh(page);
    await activate(page, 5, 4);
    await expect(page.getByTestId("remaining-seats")).toHaveText("4");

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

    // Unknown sender and empty reply are rejected understandably.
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

    // The opted-out guest received only the original invitation.
    await goto(page, "Guests");
    await page.getByRole("button", { name: /Kabir/ }).first().click();
    await expect(page.getByTestId("guest-detail").getByText("Outbound (simulated)")).toHaveCount(1);

    // A reload keeps the event (browser persistence).
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Guests" })).toBeVisible();
    await expect(page.getByText(/5 guests/)).toBeVisible();

    // Close: party of 2 (G0001) seated; headcount 2 of 4.
    await page.goto("/lab/event");
    await page.getByRole("button", { name: /Close early/ }).click();
    await page.getByRole("button", { name: /Confirm: close the event now/ }).click();
    await goto(page, "Reports");
    await expect(page.getByTestId("final-headcount")).toHaveText("2");
    await expect(page.getByRole("heading", { level: 1, name: "Final event report" })).toBeVisible();
    await expect(page.getByText(/Dietary summary \(1\)/)).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /Download guest report/ }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/guests\.csv$/);

    // Replies after closure are not accepted.
    await goto(page, "RSVP Inbox");
    await expect(
      page.getByText(/event is closed, so replies are no longer accepted/),
    ).toBeVisible();

    // Reset returns to an empty console.
    await goto(page, "Settings");
    await page.getByRole("button", { name: "Reset event" }).click();
    await page.getByRole("button", { name: /Confirm: erase this event/ }).click();
    await expect(page.getByText("No event is stored.")).toBeVisible();
    await page.goto("/lab/events");
    await expect(page.getByText("No events yet")).toBeVisible();
    await page.goto("/lab/events/new");
    await expect(page.getByLabel("Workbook file")).toBeVisible();
  });

  test("closing is idempotent and survives a reload without changing the report", async ({
    page,
  }) => {
    await openFresh(page);
    await activate(page, 5, 3);
    await reply(page, /G0001/, "yes");
    await page.goto("/lab/event");
    await page.getByRole("button", { name: /Close early/ }).click();
    await page.getByRole("button", { name: /Confirm: close the event now/ }).click();
    await goto(page, "Reports");
    await expect(page.getByTestId("final-headcount")).toHaveText("1");
    await page.reload();
    await expect(page.getByTestId("final-headcount")).toHaveText("1");
    await page.goto("/lab/activity");
    await expect(
      page.locator("#activity-list").getByRole("button", { name: /^Event closed/ }),
    ).toHaveCount(1);
  });

  test("capacity overflow waitlists a whole party and never exceeds capacity", async ({ page }) => {
    await openFresh(page);
    await activate(page, 5, 3);
    await reply(page, /G0001/, "Yes, party of 3");
    await reply(page, /G0002/, "Yes, +1");
    await reply(page, /G0003/, "yes");
    await page.goto("/lab/event");
    await page.getByRole("button", { name: /Close early/ }).click();
    await page.getByRole("button", { name: /Confirm: close the event now/ }).click();
    await goto(page, "Reports");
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
    await page.goto("/lab/event");
    await page.getByRole("button", { name: /Jump past the RSVP window/ }).click();
    await expect(
      page.getByRole("status").filter({ hasText: /closed automatically/ }),
    ).toBeVisible();
    await goto(page, "Reports");
    const email = page.getByTestId("final-email");
    await expect(email).toContainText("G0001 | ATTENDING | 2");
    await expect(email).toContainText("G0002 | DECLINED | 0");
    await expect(email).toContainText("G0003 | NO_REPLY | 0");
    await expect(email).toContainText("Total headcount (including plus-ones): 2");
    await expect(email).toContainText("vegetarian: 1");
    await expect(page.getByText(/To host@example\.com/)).toBeVisible();
    await expect(page.getByText(/\[EV-DEMO\] Final headcount/)).toBeVisible();
    // the declined guest got only the invitation
    await goto(page, "Guests");
    await page.getByRole("button", { name: /Meera/ }).first().click();
    await expect(page.getByTestId("guest-detail").getByText("Outbound (simulated)")).toHaveCount(1);
  });
});

test.describe("workbook error handling keeps the page usable", () => {
  test("wrong file type, corrupt file and a valid workbook afterwards", async ({ page }) => {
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
    await upload(page, await sampleWorkbook(page, 1));
    await expect(page.getByText(/Workbook is valid/)).toBeVisible();
  });

  test("a 500-guest workbook loads, activates and pages", async ({ page }) => {
    await openFresh(page);
    await upload(page, await sampleWorkbook(page, 500));
    await expect(page.getByText(/500 \(\d+ VIP\)/)).toBeVisible();
    await page.getByRole("button", { name: /Activate event/ }).click();
    await expect(page).toHaveURL(/\/lab\/event$/);
    await goto(page, "Guests");
    await expect(page.getByText(/1–15 of 500/)).toBeVisible();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(/16–30 of 500/)).toBeVisible();
  });
});
