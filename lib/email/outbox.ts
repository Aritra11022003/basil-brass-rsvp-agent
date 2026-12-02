// The delivery outbox: turns the engine's outbound messages into delivery records and sends them through a provider, exactly once, with
// retries, backoff, suppression and an audit trail. The engine stays the single source of what to say and to whom; this module only delivers.

import type { EventState, Message } from "@/lib/rsvp/types";
import type { DeliveryRecord, DeliveryStore, EmailProvider } from "./types";

export const MAX_ATTEMPTS = 5;
const LEASE_MS = 60_000;

export class InMemoryDeliveryStore implements DeliveryStore {
  private rows = new Map<string, DeliveryRecord>();
  async insertIfAbsent(r: DeliveryRecord) {
    if (this.rows.has(r.key)) return false;
    this.rows.set(r.key, structuredClone(r));
    return true;
  }
  async get(key: string) {
    const r = this.rows.get(key);
    return r ? structuredClone(r) : null;
  }
  async put(r: DeliveryRecord) {
    this.rows.set(r.key, structuredClone(r));
  }
  async listDue(now: number, limit: number) {
    return [...this.rows.values()]
      .filter((r) => (r.state === "queued" || r.state === "sending") && r.dueAt <= now)
      .sort((a, b) => a.dueAt - b.dueAt || a.messageId - b.messageId)
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }
  async list(eventId: string) {
    return [...this.rows.values()]
      .filter((r) => r.eventId === eventId)
      .map((r) => structuredClone(r));
  }
}

/** Retry delay: 30 s doubling to a cap of one hour, with jitter between 50% and 100%. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  return Math.round(
    Math.min(3_600_000, 30_000 * 2 ** Math.max(0, attempt - 1)) * (0.5 + random() / 2),
  );
}

/** Guests who must not receive anything: opted out in this event. (Host messages have no guest id and are never suppressed by this.) */
export function optedOutGuestIds(state: EventState): Set<string> {
  return new Set(state.guests.filter((g) => g.status === "OPTED_OUT").map((g) => g.guest.guestId));
}

export function deliveryKey(eventId: string, messageId: number) {
  return `${eventId}:${messageId}`;
}

/** Creates one delivery record per outbound message that does not have one yet. Safe to call after every engine operation. */
export async function enqueueOutbound(
  state: EventState,
  store: DeliveryStore,
  now: number,
): Promise<number> {
  const records: DeliveryRecord[] = (state.messages as Message[])
    .filter((m) => m.direction === "outbound")
    .map((m) => ({
      key: deliveryKey(state.config.eventId, m.id),
      eventId: state.config.eventId,
      messageId: m.id,
      guestId: m.guestId,
      kind: m.kind,
      to: m.address,
      subject: m.subject,
      body: m.body,
      state: "queued" as const,
      attempts: 0,
      dueAt: now,
      createdAt: now,
      updatedAt: now,
    }));
  if (store.insertManyIfAbsent) return store.insertManyIfAbsent(records);
  let added = 0;
  for (const r of records) if (await store.insertIfAbsent(r)) added += 1;
  return added;
}

/**
 * What a suppression check can answer: false (send), true or a reason string (never send: recorded as suppressed), or { deferUntil } (do not send YET:
 * the message stays queued and is tried again at that time, for example after a temporary suppression has expired).
 */
export type Verdict = boolean | string | { deferUntil: number };

export interface ProcessContext {
  provider: EmailProvider;
  from: string;
  now: number;
  /**
   * Looked up at send time, not enqueue time, so an opt-out, a bounce or a complaint that arrives while a message is queued still stops it.
   * Return true, or a short reason string (recorded as the delivery's last error), to suppress the message. May be asynchronous.
   */
  suppressed: (r: DeliveryRecord) => Verdict | Promise<Verdict>;
  /** Stop starting new sends after this time (epoch ms). Whatever is left stays queued for the next call. */
  deadline?: number;
  /** Added to guest-directed mail (everything except the host's escalation and final headcount). */
  replyTo?: string;
  /** Added to every message. */
  headers?: Record<string, string>;
  limit?: number;
  maxAttempts?: number;
  random?: () => number;
  onEvent?: (e: {
    key: string;
    event: "sent" | "simulated" | "retry" | "failed" | "suppressed";
    detail?: string;
  }) => void;
}

export interface ProcessSummary {
  attempted: number;
  sent: number;
  simulated: number;
  retried: number;
  failed: number;
  suppressed: number;
  /** Present only when a message was put off until a temporary suppression expires. */
  deferred?: number;
  /** Present and true only when the deadline stopped the run early. */
  truncated?: boolean;
}

export async function processDue(
  store: DeliveryStore,
  ctx: ProcessContext,
): Promise<ProcessSummary> {
  const out: ProcessSummary = {
    attempted: 0,
    sent: 0,
    simulated: 0,
    retried: 0,
    failed: 0,
    suppressed: 0,
  };
  const max = ctx.maxAttempts ?? MAX_ATTEMPTS;
  for (const due of await store.listDue(ctx.now, ctx.limit ?? 50)) {
    if (ctx.deadline !== undefined && Date.now() > ctx.deadline) {
      out.truncated = true;
      break;
    }
    // Re-read: another worker may have finished it since the listing.
    const r = await store.get(due.key);
    if (!r || (r.state !== "queued" && r.state !== "sending") || r.dueAt > ctx.now) continue;
    const verdict = await ctx.suppressed(r);
    if (verdict && typeof verdict === "object") {
      await store.put({
        ...r,
        state: "queued",
        dueAt: verdict.deferUntil,
        lastError: "deferred: recipient is temporarily suppressed",
        updatedAt: ctx.now,
      });
      out.deferred = (out.deferred ?? 0) + 1;
      ctx.onEvent?.({ key: r.key, event: "suppressed", detail: "deferred" });
      continue;
    }
    if (verdict) {
      await store.put({
        ...r,
        state: "suppressed",
        lastError:
          typeof verdict === "string" ? verdict : "recipient is suppressed (opted out or blocked)",
        updatedAt: ctx.now,
      });
      out.suppressed += 1;
      ctx.onEvent?.({ key: r.key, event: "suppressed" });
      continue;
    }
    // Claim: a crash after this point leaves a "sending" record whose lease expires and is picked up again. The provider idempotency key makes
    // that retry safe even if the first attempt actually went out.
    const claimed: DeliveryRecord = {
      ...r,
      state: "sending",
      attempts: r.attempts + 1,
      dueAt: ctx.now + LEASE_MS,
      updatedAt: ctx.now,
    };
    // A durable store makes the claim conditional: if another worker claimed this message first, do nothing.
    if ((await store.put(claimed)) === false) continue;
    out.attempted += 1;
    const res = await ctx.provider.send({
      to: r.to,
      from: ctx.from,
      subject: r.subject,
      body: r.body,
      idempotencyKey: r.key,
      kind: r.kind,
      ...(ctx.replyTo && r.kind !== "host_notification" && r.kind !== "final_headcount"
        ? { replyTo: ctx.replyTo }
        : {}),
      ...(ctx.headers ? { headers: ctx.headers } : {}),
    });
    if (res.ok) {
      await store.put({
        ...claimed,
        state: res.status,
        providerMessageId: res.providerMessageId,
        lastError: undefined,
        updatedAt: ctx.now,
      });
      if (res.status === "sent") out.sent += 1;
      else out.simulated += 1;
      ctx.onEvent?.({ key: r.key, event: res.status });
    } else if (res.code === "NOT_ALLOWLISTED" || res.code === "RESERVED_RECIPIENT") {
      await store.put({ ...claimed, state: "suppressed", lastError: res.code, updatedAt: ctx.now });
      out.suppressed += 1;
      ctx.onEvent?.({ key: r.key, event: "suppressed", detail: res.code });
    } else if (res.retryable && claimed.attempts < max) {
      await store.put({
        ...claimed,
        state: "queued",
        dueAt: ctx.now + backoffMs(claimed.attempts, ctx.random),
        lastError: `${res.code}: ${res.message}`,
        updatedAt: ctx.now,
      });
      out.retried += 1;
      ctx.onEvent?.({ key: r.key, event: "retry", detail: res.code });
    } else {
      await store.put({
        ...claimed,
        state: "failed",
        lastError: `${res.code}: ${res.message}`,
        updatedAt: ctx.now,
      });
      out.failed += 1;
      ctx.onEvent?.({ key: r.key, event: "failed", detail: res.code });
    }
  }
  return out;
}
