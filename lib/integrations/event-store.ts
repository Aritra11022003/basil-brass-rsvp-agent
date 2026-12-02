// Server-side storage of live events, behind a small port. The in-memory adapter is for tests and local runs ONLY: a serverless deployment loses
// it between invocations. A production adapter (a database or a key-value store) must implement the same three methods, with `update` made atomic
// by comparing `version`.

import type { EventState } from "@/lib/rsvp/types";

export interface InboundResult {
  at: number;
  outcome: { ok: boolean; code: string; message: string };
  guestId: string | null;
}

export interface LiveEventRecord {
  state: EventState;
  /** Incremented on every successful update; the compare-and-swap token. */
  version: number;
  /** Inbound message ids already handled, with their result, for duplicate protection. */
  processed: Record<string, InboundResult>;
}

/** The lightweight row shown in the events list. Read from columns, so listing never loads an event's state. */
export interface LiveEventListItem {
  eventId: string;
  name: string;
  status: "active" | "closed";
  activatedAt: number;
  windowEndsAt: number;
  closedAt: number | null;
  guests: number;
}

export interface LiveEventStore {
  /** Newest first. `limit` is clamped to 1..200. */
  list(limit: number): Promise<LiveEventListItem[]>;
  get(eventId: string): Promise<LiveEventRecord | null>;
  /** Inserts only when the event does not exist. Returns false when it does. */
  create(eventId: string, record: LiveEventRecord): Promise<boolean>;
  /** Replaces the record only when the stored version equals `expectedVersion`. Returns false on a conflict. */
  update(eventId: string, record: LiveEventRecord, expectedVersion: number): Promise<boolean>;
}

export class InMemoryLiveEventStore implements LiveEventStore {
  private rows = new Map<string, LiveEventRecord>();
  async list(limit: number) {
    return [...this.rows.values()]
      .map((r) => ({
        eventId: r.state.config.eventId,
        name: r.state.config.eventName,
        status: r.state.closed ? ("closed" as const) : ("active" as const),
        activatedAt: r.state.activatedAt,
        windowEndsAt: r.state.windowEndsAt,
        closedAt: r.state.closedAt,
        guests: r.state.guests.length,
      }))
      .sort((a, b) => b.activatedAt - a.activatedAt)
      .slice(0, Math.max(1, Math.min(limit, 200)));
  }
  async get(eventId: string) {
    const r = this.rows.get(eventId);
    return r ? structuredClone(r) : null;
  }
  async create(eventId: string, record: LiveEventRecord) {
    if (this.rows.has(eventId)) return false;
    this.rows.set(eventId, structuredClone(record));
    return true;
  }
  async update(eventId: string, record: LiveEventRecord, expectedVersion: number) {
    const cur = this.rows.get(eventId);
    if (!cur || cur.version !== expectedVersion) return false;
    this.rows.set(eventId, structuredClone(record));
    return true;
  }
}
