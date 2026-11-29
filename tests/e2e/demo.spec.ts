import { expect, test } from "./fixtures";
import { goto, openFresh, upload } from "./helpers";

// The assignment demonstration, driven through the real interface exactly as the video does it: demo workbook, activation, the scripted synthetic replies,
// forced closure, final report and CSV. The numbers asserted come from the engine, through the page.

test("assignment demo: workbook to final report, through the interface", async ({ page }) => {
  await openFresh(page);
  const res = await page.request.get("/api/v1/workbook/sample?scenario=assignment-demo");
  expect(res.status()).toBe(200);
  await upload(page, {
    name: "basil-brass-assignment-demo-20-guests.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await res.body(),
  });
  await expect(page.getByText(/Workbook is valid/)).toBeVisible();
  await expect(page.getByText("20 (3 VIP)")).toBeVisible();
  await page.getByRole("button", { name: /Activate event/ }).click();
  await expect(page).toHaveURL(/\/lab\/event$/);
  await expect(page.getByTestId("venue-capacity")).toHaveText("14");

  await goto(page, "RSVP Inbox");
  const panel = page.locator("#demo-script");
  await expect(panel).toBeVisible();
  const total = await panel.getByRole("listitem").count();
  expect(total).toBe(17);
  for (let n = 1; n <= total; n += 1) {
    await panel.getByRole("button", { name: new RegExp(`^Use reply ${n} from`) }).click();
    await page.getByRole("button", { name: /Send simulated reply/ }).click();
    await expect(
      panel
        .getByRole("listitem")
        .nth(n - 1)
        .getByText("Sent"),
    ).toBeVisible();
  }

  // The engine's answer, as shown on the event workspace before closure.
  await page.goto("/lab/event");
  await expect(page.getByTestId("allocated-headcount")).toHaveText("14"); // capacity exhausted, never exceeded

  // Close and read the report.
  await page.getByRole("button", { name: /Jump past the RSVP window/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /closed automatically/ })).toBeVisible();
  await goto(page, "Reports");
  await expect(page.getByTestId("final-headcount")).toHaveText("14");
  const email = page.getByTestId("final-email");
  for (const line of [
    "G001 | ATTENDING | 2",
    "G005 | ATTENDING | 3",
    "G010 | ATTENDING | 3",
    "G011 | ATTENDING | 1",
    "G018 | ATTENDING | 2",
    "G004 | DECLINED | 0",
    "G009 | DECLINED | 0",
    "G007 | DECLINED | 0",
    "G014 | WAITLISTED | 0",
    "G006 | WAITLISTED | 0",
    "G003 | NO_REPLY | 0",
    "Total headcount (including plus-ones): 14",
    "vegetarian: 1",
    "gluten-free: 1",
    "vegan: 1",
  ])
    await expect(email).toContainText(line);
  await expect(page.getByText(/\[EV-01\] Final headcount/)).toBeVisible();

  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Download guest report/ }).click(),
  ]);
  expect(csv.suggestedFilename()).toBe("EV-01-guests.csv");

  // The silent VIP was escalated, once.
  await goto(page, "Live Activity");
  await expect(
    page.locator("#activity-list").getByRole("button", { name: /^Event closed|^Window closed/ }),
  ).toHaveCount(1);
  await goto(page, "RSVP Inbox");
  await page.getByRole("button", { name: /^Outbound/ }).click();
  await expect(page.getByText("[EV-01] ESCALATION [G003]")).toHaveCount(1);
});
