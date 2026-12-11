import { openLiveEnabled } from "@/lib/integrations/open-live";
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/config/env";
import { activateEvent, closeEvent, currentAllocation } from "@/lib/rsvp/engine";
import { newRequestId } from "@/lib/errors/envelope";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// Application health for monitors and people. It runs a tiny deterministic self-check of the RSVP engine and reports which integrations are
// configured, as booleans and fixed labels only. It never returns environment values, secrets, connection strings, stack traces or paths.

const STARTED = Date.now();

function engineSelfCheck(): boolean {
  try {
    const cfg = {
      eventId: "HC",
      eventName: "Health check",
      venueCapacity: 2,
      hostEmail: "host@example.com",
      reminderGapMinutes: 30,
      rsvpWindowMinutes: 60,
    };
    const guests = [1, 2, 3].map((n) => ({
      guestId: `G${n}`,
      name: `G${n}`,
      email: `g${n}@example.com`,
      vip: false,
      rowNumber: n + 1,
    }));
    const s = activateEvent(cfg, guests, 0, "health");
    const closed = closeEvent(s, 1);
    return (
      currentAllocation(s).capacity === 2 && closed.state.closed && closed.state.report !== null
    );
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  const requestId = newRequestId();
  if (!rateLimit(`health:${clientKey(request.headers)}`, 60, 60_000))
    return NextResponse.json(
      { status: "rate_limited", request_id: requestId },
      { status: 429, headers: { "cache-control": "no-store", "retry-after": "30" } },
    );
  let geminiConfigured = false;
  try {
    geminiConfigured = Boolean(getEnv().GEMINI_API_KEY);
  } catch {
    geminiConfigured = false;
  }
  const engine = engineSelfCheck();
  const body = {
    status: engine ? "ok" : "degraded",
    service: "basil-brass-rsvp-agent",
    mode: "simulation",
    commit: (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || null,
    uptime_seconds: Math.round((Date.now() - STARTED) / 1000),
    checks: {
      engine: engine ? "ok" : "failed",
      interpreter: geminiConfigured ? "gemini-configured" : "deterministic-fallback",
      database: "not_used",
      email: openLiveEnabled() ? "live" : "simulated",
    },
    live_uploads: openLiveEnabled(),
    request_id: requestId,
  };
  return NextResponse.json(body, {
    status: engine ? 200 : 503,
    headers: { "cache-control": "no-store" },
  });
}
