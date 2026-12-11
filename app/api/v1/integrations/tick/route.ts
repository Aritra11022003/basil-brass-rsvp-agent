import { type NextRequest } from "next/server";
import { fail, ok } from "@/lib/errors/envelope";
import { failure, json, newRequestId, requireSecret } from "@/lib/integrations/http";
import { tickAllLive } from "@/lib/integrations/live-service";
import { runGmailPoll } from "@/lib/integrations/gmail-runtime";
import { buildLiveDeps } from "@/lib/integrations/runtime";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// POST /api/v1/integrations/tick: ONE call for an external scheduler to make about every minute (Authorization: Bearer <TICK_ONLY_SECRET>, empty body; no other secret is accepted).
// It walks every active live event (and recently closed ones with mail still queued): closes events whose window has ended, sends due reminders, and
// delivers queued mail with retries. It is safe to overlap or repeat: every step is idempotent and committed atomically. It stops starting new sends when its
// time budget (TICK_BUDGET_MS, default 8000, at most 50000) is used up, leaves the rest queued for the next beat, and says so (truncated: true).
// When EMAIL_INBOUND=gmail is configured, the beat first reads unread replies from the Gmail mailbox (reported as `inbox`).
// Each call records a heartbeat that the dashboard uses to warn when the scheduler has stopped.

export async function POST(request: NextRequest) {
  const requestId = newRequestId();
  if (!rateLimit(`tick:${clientKey(request.headers)}`, 30, 60_000))
    return json(fail("RATE_LIMITED", "Too many requests.", requestId), 429, {
      "retry-after": "10",
    });
  const denied = requireSecret(request.headers, process.env.TICK_ONLY_SECRET, requestId);
  if (denied) return denied;
  const budget = Math.max(1000, Math.min(Number(process.env.TICK_BUDGET_MS) || 8000, 50_000));
  try {
    const deps = buildLiveDeps();
    // When Gmail is the inbound channel, read replies first (within a third of the budget) so the same beat can answer them.
    const inbox = await runGmailPoll(deps, { deadline: deps.now() + Math.floor(budget / 3) });
    const result = await tickAllLive(deps, { budgetMs: budget });
    return json(ok(inbox ? { ...result, inbox } : result), 200);
  } catch (error) {
    return failure(error, "The tick could not be completed.", requestId);
  }
}
