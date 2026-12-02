// Durable storage for live events on Supabase (PostgreSQL), behind the same two ports the in-memory stores implement. It talks to the database only
// through the functions public.bb_live_* in db/live/20261201000100_bb_live_integration.sql, called with the service-role key from the server. Every
// write that matters (event commit, delivery claim) is a compare-and-swap inside one database transaction, so concurrent serverless invocations can
// race safely. The migration has not been applied to any project: see docs/integrations/RESEND-AND-INBOUND-RSVP.md.

import { DatabaseUnavailableError } from "@/lib/database/errors";
import type { DeliveryRecord, DeliveryStore } from "@/lib/email/types";
import type { LiveEventListItem, LiveEventRecord, LiveEventStore } from "./event-store";
import {
  normalizeAddress,
  type HeartbeatSummary,
  type LiveOpsStore,
  type ProviderEvent,
  type ProviderEventResult,
  type SoftBouncePolicy,
  type SuppressionKind,
  type SuppressionRecord,
} from "./ops-store";

/** The slice of the Supabase client this module uses. The real client satisfies it; tests pass a mock. */
export interface SupabaseRpc {
  rpc(
    fn: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
}

/** A rule enforced by the database (for example "a closed event cannot be reopened"). Not an outage. */
export class LiveStoreRuleError extends Error {
  constructor(readonly rule: string) {
    super(`live store rule violated: ${rule}`);
    this.name = "LiveStoreRuleError";
  }
}

/**
 * Calls one function. Rule violations raised by the database become LiveStoreRuleError; any other failure (network, permission, missing function)
 * becomes DatabaseUnavailableError, whose message never contains the provider's text, a URL or a key. The caller maps it to HTTP 503.
 */
async function call(db: SupabaseRpc, fn: string, args: Record<string, unknown>): Promise<unknown> {
  let res: Awaited<ReturnType<SupabaseRpc["rpc"]>>;
  try {
    res = await db.rpc(fn, args);
  } catch {
    throw new DatabaseUnavailableError("event store unreachable");
  }
  if (res.error) {
    if (res.error.code === "P0001" && /EVENT_REOPEN_FORBIDDEN/.test(res.error.message))
      throw new LiveStoreRuleError("a closed event cannot be reopened");
    throw new DatabaseUnavailableError(
      `event store error${res.error.code ? ` (${res.error.code})` : ""}`,
    );
  }
  return res.data;
}

/** The database stores whole milliseconds: a fractional value (for example a jittered retry delay) is rounded before it is sent. */
const wire = (r: DeliveryRecord): DeliveryRecord => ({
  ...r,
  dueAt: Math.round(r.dueAt),
  createdAt: Math.round(r.createdAt),
  updatedAt: Math.round(r.updatedAt),
});

const asObject = (v: unknown): Record<string, unknown> | null => {
  const x = typeof v === "string" ? safeJson(v) : v;
  return x !== null && typeof x === "object" && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : null;
};
function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export class SupabaseLiveEventStore implements LiveEventStore {
  constructor(private readonly db: SupabaseRpc) {}

  async list(limit: number): Promise<LiveEventListItem[]> {
    const data = await call(this.db, "bb_live_list_events", { p_limit: limit });
    const list = typeof data === "string" ? safeJson(data) : data;
    if (!Array.isArray(list)) return [];
    return list.flatMap((v) => {
      const o = asObject(v);
      if (!o || typeof o.eventId !== "string") return [];
      return [
        {
          eventId: o.eventId,
          name: String(o.name ?? ""),
          status: o.status === "closed" ? ("closed" as const) : ("active" as const),
          activatedAt: Number(o.activatedAt),
          windowEndsAt: Number(o.windowEndsAt),
          closedAt: o.closedAt === null || o.closedAt === undefined ? null : Number(o.closedAt),
          guests: Number(o.guests ?? 0),
        },
      ];
    });
  }

  async get(eventId: string): Promise<LiveEventRecord | null> {
    const r = asObject(await call(this.db, "bb_live_get_event", { p_ref: eventId }));
    const state = asObject(r?.state);
    if (!r || !state || typeof r.version !== "number") return null;
    return {
      state: state as unknown as LiveEventRecord["state"],
      version: r.version,
      processed: (asObject(r.processed) ?? {}) as LiveEventRecord["processed"],
    };
  }

  async create(eventId: string, record: LiveEventRecord): Promise<boolean> {
    const s = record.state;
    const data = await call(this.db, "bb_live_create_event", {
      p_ref: eventId,
      p_name: s.config.eventName,
      p_host_email: s.config.hostEmail,
      p_capacity: s.config.venueCapacity,
      p_gap_minutes: s.config.reminderGapMinutes,
      p_window_minutes: s.config.rsvpWindowMinutes,
      p_activated_ms: s.activatedAt,
      p_window_ends_ms: s.windowEndsAt,
      p_state: s,
      p_guests: s.guests.map((g) => ({
        guestId: g.guest.guestId,
        name: g.guest.name,
        email: g.guest.email,
        vip: g.guest.vip,
        rowNumber: g.guest.rowNumber,
      })),
    });
    return data === true;
  }

  async update(
    eventId: string,
    record: LiveEventRecord,
    expectedVersion: number,
  ): Promise<boolean> {
    const data = await call(this.db, "bb_live_commit_event", {
      p_ref: eventId,
      p_expected: expectedVersion,
      p_state: record.state,
      p_processed: record.processed,
    });
    return data === true;
  }
}

function toRecord(v: unknown): DeliveryRecord | null {
  const o = asObject(v);
  if (!o || typeof o.key !== "string") return null;
  return {
    key: o.key,
    eventId: String(o.eventId),
    messageId: Number(o.messageId),
    guestId: typeof o.guestId === "string" ? o.guestId : null,
    kind: o.kind as DeliveryRecord["kind"],
    to: String(o.to),
    subject: String(o.subject),
    body: String(o.body),
    state: o.state as DeliveryRecord["state"],
    attempts: Number(o.attempts),
    dueAt: Number(o.dueAt),
    lastError: typeof o.lastError === "string" ? o.lastError : undefined,
    providerMessageId: typeof o.providerMessageId === "string" ? o.providerMessageId : undefined,
    createdAt: Number(o.createdAt),
    updatedAt: Number(o.updatedAt),
  };
}

function toRecords(v: unknown): DeliveryRecord[] {
  const list = typeof v === "string" ? safeJson(v) : v;
  return Array.isArray(list)
    ? list.map(toRecord).filter((r): r is DeliveryRecord => r !== null)
    : [];
}

export class SupabaseDeliveryStore implements DeliveryStore {
  constructor(private readonly db: SupabaseRpc) {}

  async insertIfAbsent(r: DeliveryRecord): Promise<boolean> {
    return (await call(this.db, "bb_live_delivery_insert", { p: wire(r) })) === true;
  }
  async insertManyIfAbsent(records: DeliveryRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    const n = await call(this.db, "bb_live_delivery_insert_many", { p: records.map(wire) });
    return typeof n === "number" ? n : 0;
  }
  async get(key: string): Promise<DeliveryRecord | null> {
    return toRecord(await call(this.db, "bb_live_delivery_get", { p_key: key }));
  }
  /** False when the database refused the write: a lost claim race, or a record that is already finished. */
  async put(r: DeliveryRecord): Promise<boolean> {
    return (await call(this.db, "bb_live_delivery_put", { p: wire(r) })) === true;
  }
  async listDue(now: number, limit: number): Promise<DeliveryRecord[]> {
    return toRecords(
      await call(this.db, "bb_live_delivery_list_due", { p_now_ms: now, p_limit: limit }),
    );
  }
  async list(eventId: string): Promise<DeliveryRecord[]> {
    return toRecords(await call(this.db, "bb_live_delivery_list", { p_event_ref: eventId }));
  }
}

const KINDS: ReadonlySet<string> = new Set([
  "complaint",
  "hard_bounce",
  "provider_suppressed",
  "soft_bounce_limit",
]);

export class SupabaseLiveOpsStore implements LiveOpsStore {
  constructor(private readonly db: SupabaseRpc) {}

  async checkSuppressed(addresses: string[], now: number): Promise<SuppressionRecord[]> {
    const unique = [...new Set(addresses.map(normalizeAddress))].filter(Boolean);
    if (unique.length === 0) return [];
    const data = await call(this.db, "bb_live_suppression_check", {
      p_addresses: unique,
      p_now_ms: now,
    });
    const list = typeof data === "string" ? safeJson(data) : data;
    if (!Array.isArray(list)) return [];
    return list.flatMap((v) => {
      const o = asObject(v);
      if (!o || typeof o.address !== "string" || !KINDS.has(String(o.kind))) return [];
      return [
        {
          address: o.address,
          kind: o.kind as SuppressionKind,
          reason: String(o.reason ?? ""),
          untilMs: o.untilMs === null || o.untilMs === undefined ? null : Number(o.untilMs),
        },
      ];
    });
  }

  async applyProviderEvent(
    event: ProviderEvent,
    policy: SoftBouncePolicy,
  ): Promise<ProviderEventResult> {
    const data = asObject(
      await call(this.db, "bb_live_provider_event_apply", {
        p: { ...event, at: Math.round(event.at), addresses: event.addresses.map(normalizeAddress) },
        p_policy: policy,
      }),
    );
    const results = Array.isArray(data?.results)
      ? (data!.results as ProviderEventResult["results"])
      : [];
    return { duplicate: data?.duplicate === true, results };
  }

  async recordHeartbeat(at: number, summary: HeartbeatSummary): Promise<void> {
    await call(this.db, "bb_live_heartbeat_record", {
      p_at_ms: Math.round(at),
      p_summary: summary,
    });
  }

  async lastHeartbeat() {
    const o = asObject(await call(this.db, "bb_live_heartbeat_get", {}));
    const summary = asObject(o?.summary);
    if (!o || !summary || typeof o.at !== "number") return null;
    return { at: o.at, summary: summary as unknown as HeartbeatSummary };
  }
}
