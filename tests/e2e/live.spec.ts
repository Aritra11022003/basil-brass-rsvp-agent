import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// The Live Events screen, against MOCKED server responses (no live backend, no real data): the access prompt, the list and summary, failures, auto
// refresh, and that the access code stays in this tab only. The server routes themselves are covered by tests/unit/live-summary.test.ts.

const CODE = "fixture-view-code-0123456789ab";
const ok = (data: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify({ success: true, data }),
});
const err = (status: number, code: string) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify({
    success: false,
    error: { code, message: "x", details: null, request_id: "req_x" },
  }),
});

const list = (guests = 6) => ({
  events: [
    {
      event_id: "EV-77",
      name: "Fixture Dinner",
      status: "active",
      activated_at: 1_700_000_000_000,
      window_ends_at: 1_700_007_200_000,
      closed_at: null,
      guests,
    },
    {
      event_id: "EV-70",
      name: "Earlier Offsite",
      status: "closed",
      activated_at: 1_690_000_000_000,
      window_ends_at: 1_690_007_200_000,
      closed_at: 1_690_007_300_000,
      guests: 40,
    },
  ],
  email: { mode: "simulated", degraded: false },
  scheduler: { last_tick_at: 1_700_000_040_000, age_seconds: 60, stale: false, last_summary: null },
  server_time: 1_700_000_100_000,
});
const summary = (confirmed = 2) => ({
  summary: {
    event: {
      event_id: "EV-77",
      name: "Fixture Dinner",
      status: "active",
      capacity: 4,
      reminder_gap_minutes: 30,
      rsvp_window_minutes: 120,
      activated_at: 1_700_000_000_000,
      window_ends_at: 1_700_007_200_000,
      closed_at: null,
      window_open: true,
      version: 5,
    },
    guests: {
      total: 6,
      vip: 2,
      by_status: {
        INVITED: 3,
        CONFIRMED: confirmed,
        MAYBE: 0,
        CONDITIONAL: 0,
        UNCLEAR: 0,
        DECLINED: 1,
        OPTED_OUT: 0,
      },
      replied: 3,
      awaiting_reply: 3,
      allocated_headcount: confirmed,
      remaining_capacity: 4 - confirmed,
      waitlisted_parties: 1,
      plus_ones_seated: 1,
      silent_vips: 2,
    },
    deliveries: {
      total: 9,
      by_state: { queued: 1, sending: 0, sent: 6, simulated: 0, failed: 2, suppressed: 0 },
      pending: 1,
      by_kind: {
        invitation: { sent: 6, failed: 1, queued: 0 },
        acknowledgement: { sent: 0, failed: 1, queued: 1 },
      },
      oldest_pending_age_seconds: 180,
      failed: [
        {
          key: "EV-77:7",
          kind: "invitation",
          guest_id: "G004",
          attempts: 1,
          last_error: "invalid_from_address: The from address is invalid",
        },
        {
          key: "EV-77:9",
          kind: "acknowledgement",
          guest_id: "G001",
          attempts: 5,
          last_error: "rate_limit_exceeded: slow down",
        },
      ],
      failed_more: 0,
    },
    reminders: {
      sent_total: 4,
      guests_reminded: 2,
      by_round: { "1": 2, "2": 2 },
      last_sent_at: 1_700_003_600_000,
    },
    closure: {
      closed: false,
      closed_at: null,
      final_headcount: null,
      escalations: 0,
      final_headcount_delivery: null,
    },
    suppression: {
      addresses: 2,
      guests_unreachable: 1,
      host_unreachable: false,
      by_kind: { hard_bounce: 1, soft_bounce_limit: 1 },
    },
    inbound: {
      total: 6,
      applied: 3,
      ignored_auto_replies: 2,
      ignored_delivery_notices: 0,
      held_for_review: 1,
    },
  },
  email: { mode: "simulated", degraded: false },
  server_time: 1_700_000_100_000,
});

interface Calls {
  auth: Array<string | undefined>;
  urls: string[];
}
async function mockApi(
  page: Page,
  handlers: { list: () => object; summary: () => object },
  calls: Calls,
) {
  await page.route("**/api/v1/integrations/live/events**", async (route) => {
    const req = route.request();
    calls.auth.push(req.headers()["authorization"]);
    calls.urls.push(new URL(req.url()).pathname);
    const isList = new URL(req.url()).pathname.endsWith("/events");
    await route.fulfill(isList ? (handlers.list() as never) : (handlers.summary() as never));
  });
}
function watch(page: Page) {
  const problems: string[] = [];
  page.on(
    "console",
    (m) =>
      m.type() === "error" &&
      !/status of 40[13]|status of 503/.test(m.text()) &&
      problems.push(`console: ${m.text()}`),
  );
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}
async function enter(page: Page, code = CODE) {
  await page.goto("/lab/live");
  await page.getByLabel("Access code").fill(code);
  await page.getByRole("button", { name: "Show live events" }).click();
}

test("without an access code nothing is requested, and the sidebar offers the screen", async ({
  page,
}) => {
  const problems = watch(page);
  const calls: Calls = { auth: [], urls: [] };
  await mockApi(page, { list: () => ok(list()), summary: () => ok(summary()) }, calls);
  await page.goto("/lab");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Live Events/ })
    .click();
  await expect(page).toHaveURL(/\/lab\/live$/);
  await expect(page.getByRole("heading", { level: 1, name: "Live Events" })).toBeVisible();
  await expect(page.getByLabel("Access code")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show live events" })).toBeDisabled();
  expect(calls.urls).toEqual([]);
  expect(problems).toEqual([]);
});

test("with the code it lists the events and shows counts, deliveries, reminders and closure; the code stays in this tab", async ({
  page,
}) => {
  const problems = watch(page);
  const calls: Calls = { auth: [], urls: [] };
  await mockApi(page, { list: () => ok(list()), summary: () => ok(summary()) }, calls);
  await enter(page);
  await expect(page.getByText("2 live events")).toBeVisible();
  await expect(page.getByText("Simulated: nothing is delivered")).toBeVisible();
  await expect(page.getByTestId("live-guests")).toHaveText("6");
  await expect(page.getByTestId("live-headcount")).toHaveText("2");
  await expect(page.getByTestId("live-awaiting")).toHaveText("3");
  await expect(page.getByTestId("live-waitlisted")).toHaveText("1");
  await expect(page.getByTestId("live-status-CONFIRMED")).toHaveText("2");
  await expect(page.getByTestId("live-status-DECLINED")).toHaveText("1");
  await expect(page.getByTestId("live-delivery-sent")).toHaveText("6");
  await expect(page.getByTestId("live-delivery-failed")).toHaveText("2");
  await expect(page.getByText("1 message waiting, the oldest for 3 min.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Failed deliveries (2)" })).toBeVisible();
  await expect(page.getByTestId("live-failed")).toContainText(
    "invalid_from_address: The from address is invalid",
  );
  await expect(page.getByTestId("live-reminders")).toContainText("Reminders sent4");
  await expect(page.getByTestId("live-closure")).toContainText("RSVP window open");
  await expect(page.getByTestId("live-inbound-applied")).toHaveText("3");
  await expect(page.getByTestId("live-inbound-held")).toHaveText("1");
  await expect(page.getByTestId("live-suppression")).toContainText("1 guest unreachable");
  await expect(page.getByTestId("live-suppression-kinds")).toContainText(
    "Hard bounce (permanent): 1",
  );
  await expect(page.getByTestId("live-scheduler")).toContainText("Scheduler last ran 60s ago");
  // every request carried the code as a bearer credential, never in the URL; nothing personal is on the page
  expect(calls.auth.every((a) => a === `Bearer ${CODE}`)).toBe(true);
  expect(calls.urls.every((u) => !u.includes(CODE))).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem("bb-live-access"))).toBe(CODE);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(CODE);
  expect(await page.locator("main").innerText()).not.toMatch(/@/);
  // forgetting the code clears it and returns to the prompt
  await page.getByRole("button", { name: "Forget access code" }).click();
  await expect(page.getByLabel("Access code")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("bb-live-access"))).toBeNull();
  expect(problems).toEqual([]);
});

test("selecting another event loads its summary, and the page refreshes by itself", async ({
  page,
}) => {
  await page.clock.install();
  const calls: Calls = { auth: [], urls: [] };
  let confirmed = 2;
  await mockApi(page, { list: () => ok(list()), summary: () => ok(summary(confirmed)) }, calls);
  await enter(page);
  await expect(page.getByTestId("live-headcount")).toHaveText("2");
  await page.getByRole("row", { name: /Earlier Offsite/ }).click();
  await expect.poll(() => calls.urls.some((u) => u.endsWith("/EV-70"))).toBe(true);
  confirmed = 3;
  const before = calls.urls.length;
  await page.clock.fastForward(16_000);
  await expect.poll(() => calls.urls.length).toBeGreaterThan(before);
  await expect(page.getByTestId("live-headcount")).toHaveText("3");
});

test("a wrong code is refused and forgotten; an unavailable store is reported and recovers", async ({
  page,
}) => {
  const problems = watch(page);
  const calls: Calls = { auth: [], urls: [] };
  let mode: "auth" | "store" | "ok" = "auth";
  await mockApi(
    page,
    {
      list: () =>
        mode === "auth"
          ? err(401, "UNAUTHORIZED")
          : mode === "store"
            ? err(503, "STORE_UNAVAILABLE")
            : ok(list()),
      summary: () => ok(summary()),
    },
    calls,
  );
  await enter(page, "wrong-code-wrong-code-0000");
  await expect(page.locator(".bb-callout[role=alert]")).toContainText(
    "That access code was not accepted.",
  );
  await expect(page.getByLabel("Access code")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("bb-live-access"))).toBeNull();

  mode = "store";
  await page.getByLabel("Access code").fill(CODE);
  await page.getByRole("button", { name: "Show live events" }).click();
  await expect(page.locator(".bb-callout[role=alert]")).toContainText(
    "event store is not available",
  );
  mode = "ok";
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("2 live events")).toBeVisible();
  await expect(page.locator(".bb-callout[role=alert]")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a stopped scheduler is called out, and a missing heartbeat says the scheduler has never run", async ({
  page,
}) => {
  const calls: Calls = { auth: [], urls: [] };
  const stale = {
    ...list(),
    scheduler: {
      last_tick_at: 1_700_000_000_000,
      age_seconds: 900,
      stale: true,
      last_summary: null,
    },
  };
  await mockApi(page, { list: () => ok(stale), summary: () => ok(summary()) }, calls);
  await enter(page);
  await expect(page.getByTestId("live-scheduler-stale")).toContainText("last ran 15 minutes ago");
  await page.unroute("**/api/v1/integrations/live/events**");
  const never = {
    ...list(),
    scheduler: { last_tick_at: null, age_seconds: null, stale: true, last_summary: null },
  };
  await mockApi(page, { list: () => ok(never), summary: () => ok(summary()) }, calls);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByTestId("live-scheduler-stale")).toContainText(
    "never called the tick endpoint",
  );
});

test("an empty list explains itself, and the screen is accessible and fits a phone", async ({
  page,
}) => {
  const calls: Calls = { auth: [], urls: [] };
  await mockApi(
    page,
    {
      list: () => ok({ events: [], email: { mode: "live", degraded: false }, server_time: 1 }),
      summary: () => ok(summary()),
    },
    calls,
  );
  await enter(page);
  await expect(page.getByText("No live events yet")).toBeVisible();
  await expect(page.getByText("Live email")).toBeVisible();
  const axeEmpty = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(axeEmpty.violations.map((v) => v.id)).toEqual([]);

  const full: Calls = { auth: [], urls: [] };
  await page.unroute("**/api/v1/integrations/live/events**");
  await mockApi(page, { list: () => ok(list()), summary: () => ok(summary()) }, full);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByTestId("live-guests")).toHaveText("6");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
  ).toBe(false);
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
});
