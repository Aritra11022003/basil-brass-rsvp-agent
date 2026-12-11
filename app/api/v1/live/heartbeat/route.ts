import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId } from "@/lib/integrations/http";
import { runGmailPoll } from "@/lib/integrations/gmail-runtime";
import { tickAllLive } from "@/lib/integrations/live-service";
import { openLiveEnabled } from "@/lib/integrations/open-live";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// POST /api/v1/live/heartbeat: the scheduler beat for open live mode, callable WITHOUT a secret so that a free cron (a GitHub Actions schedule) and the open
// console can keep real events moving: read replies, send due reminders, close events whose window has ended, deliver queued mail.
// It exists only when open live uploads are on (otherwise 404). It is safe to call by anyone, repeatedly: every step is idempotent and committed
// atomically, the response carries counts only (no names, addresses or event ids), and it is rate limited so it cannot hammer the mailbox:
// one beat per 20 seconds across the whole instance, six per minute per visitor. The secret-protected /api/v1/integrations/tick is unchanged.

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!openLiveEnabled())
    return json(fail("NOT_FOUND", "Live uploads are not enabled.", requestId), 404);
  if (
    !rateLimit(`live-heartbeat:${clientKey(request.headers)}`, 6, 60_000) ||
    !rateLimit("live-heartbeat:all", 3, 60_000)
  )
    return json(fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId), 429, {
      "retry-after": "20",
    });
  try {
    const budget = 8000;
    const deps = buildLiveDeps();
    const inbox = await runGmailPoll(deps, { deadline: deps.now() + Math.floor(budget / 3) });
    const result = await tickAllLive(deps, { budgetMs: budget });
    return json(
      ok({
        events: result.events.length,
        reminders_sent: result.events.reduce((n, e) => n + (e.reminders_sent ?? 0), 0),
        truncated: result.truncated,
        inbox: inbox
          ? inbox.ok
            ? {
                fetched: inbox.fetched,
                applied: inbox.applied,
                duplicates: inbox.duplicates,
                ignored: inbox.ignored,
                held: inbox.held,
                rejected: inbox.rejected,
                errors: inbox.errors,
              }
            : { error: "mailbox_unavailable" }
          : null,
      }),
      200,
    );
  } catch (error) {
    return failure(error, "The beat could not be completed.", requestId);
  }
}
