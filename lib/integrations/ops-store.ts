// Operational state that is not an event: the suppression list (addresses that must receive no further email), the provider webhook events already applied,
// and the scheduler's heartbeat. Behind a port, like the event and delivery stores; the in-memory adapter is for tests and local runs only.

export type SuppressionKind =
  "complaint" | "hard_bounce" | "provider_suppressed" | "soft_bounce_limit";
export type ProviderEventType = "hard_bounce" | "soft_bounce" | "complaint" | "suppressed" | "note";

export interface SuppressionRecord {
  /** Lower-cased. */
  address: string;
  kind: SuppressionKind;
  reason: string;
  /** null = permanent. */
  untilMs: number | null;
}

export interface ProviderEvent {
  /** The provider's own id for this webhook delivery (the Svix message id): a retry carries the same one. */
  id: string;
  type: ProviderEventType;
  addresses: string[];
  providerMessageId: string | null;
  at: number;
  detail: string;
}

/** Soft bounces: `limit` of them inside `windowMs` suppress the address for `suppressMs`. */
export interface SoftBouncePolicy {
  limit: number;
  windowMs: number;
  suppressMs: number;
}
export const DEFAULT_SOFT_POLICY: SoftBouncePolicy = {
  limit: 3,
  windowMs: 7 * 86_400_000,
  suppressMs: 72 * 3_600_000,
};

export interface ProviderEventResult {
  duplicate: boolean;
  results: Array<{
    address: string;
    action: "suppressed_permanent" | "suppressed_temporary" | "soft_strike";
    kind?: SuppressionKind;
    strikes?: number;
  }>;
}

export interface HeartbeatSummary {
  events: number;
  reminders_sent: number;
  closed: number;
  deliveries_attempted: number;
  truncated: boolean;
  duration_ms: number;
}

export interface LiveOpsStore {
  /** The subset of `addresses` that may not be emailed at `now`. */
  checkSuppressed(addresses: string[], now: number): Promise<SuppressionRecord[]>;
  /** Applies a provider event exactly once; a repeat of the same id changes nothing. */
  applyProviderEvent(event: ProviderEvent, policy: SoftBouncePolicy): Promise<ProviderEventResult>;
  recordHeartbeat(at: number, summary: HeartbeatSummary): Promise<void>;
  lastHeartbeat(): Promise<{ at: number; summary: HeartbeatSummary } | null>;
}

export const normalizeAddress = (a: string) => a.trim().toLowerCase();
const RANK: Record<SuppressionKind, number> = {
  complaint: 4,
  hard_bounce: 3,
  provider_suppressed: 2,
  soft_bounce_limit: 1,
};

export class InMemoryLiveOpsStore implements LiveOpsStore {
  private suppressions = new Map<string, SuppressionRecord>();
  private seen = new Set<string>();
  private strikes = new Map<string, number[]>();
  private beat: { at: number; summary: HeartbeatSummary } | null = null;

  async checkSuppressed(addresses: string[], now: number) {
    const out: SuppressionRecord[] = [];
    for (const a of new Set(addresses.map(normalizeAddress))) {
      const s = this.suppressions.get(a);
      if (s && (s.untilMs === null || s.untilMs > now)) out.push({ ...s });
    }
    return out;
  }

  async applyProviderEvent(
    e: ProviderEvent,
    policy: SoftBouncePolicy,
  ): Promise<ProviderEventResult> {
    if (this.seen.has(e.id)) return { duplicate: true, results: [] };
    this.seen.add(e.id);
    const results: ProviderEventResult["results"] = [];
    for (const raw of e.addresses) {
      const a = normalizeAddress(raw);
      if (a.length < 3 || a.length > 254) continue;
      if (e.type === "hard_bounce" || e.type === "complaint" || e.type === "suppressed") {
        const kind: SuppressionKind =
          e.type === "complaint"
            ? "complaint"
            : e.type === "hard_bounce"
              ? "hard_bounce"
              : "provider_suppressed";
        const cur = this.suppressions.get(a);
        const stronger = !cur || RANK[kind] > RANK[cur.kind];
        this.suppressions.set(a, {
          address: a,
          kind: stronger ? kind : cur!.kind,
          reason: stronger ? e.detail.slice(0, 300) || kind : cur!.reason,
          untilMs: null,
        });
        results.push({ address: a, action: "suppressed_permanent", kind });
      } else if (e.type === "soft_bounce") {
        const list = [...(this.strikes.get(a) ?? []), e.at];
        this.strikes.set(a, list);
        const inWindow = list.filter((t) => t <= e.at && t > e.at - policy.windowMs).length;
        if (inWindow >= policy.limit) {
          const cur = this.suppressions.get(a);
          if (!cur || cur.untilMs !== null)
            this.suppressions.set(a, {
              address: a,
              kind: "soft_bounce_limit",
              reason: "repeated soft bounces",
              untilMs: Math.max(cur?.untilMs ?? 0, e.at + policy.suppressMs),
            });
          results.push({
            address: a,
            action: "suppressed_temporary",
            kind: "soft_bounce_limit",
            strikes: inWindow,
          });
        } else results.push({ address: a, action: "soft_strike", strikes: inWindow });
      }
    }
    return { duplicate: false, results };
  }

  async recordHeartbeat(at: number, summary: HeartbeatSummary) {
    this.beat = { at, summary: { ...summary } };
  }
  async lastHeartbeat() {
    return this.beat ? { at: this.beat.at, summary: { ...this.beat.summary } } : null;
  }
}
