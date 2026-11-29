import { parseEventState } from "@/lib/rsvp/state-validate";
import { MAX_ACTIVITY } from "./memory-repository";
import type { ActivityRecord, EventRepository, EventSnapshot } from "./types";

export const STATE_KEY = "bb-lab-state-v1";
export const ACTIVITY_KEY = "bb-lab-activity-v1";

/** Browser-storage adapter (the demo's persistence). Everything is validated on the way in; unavailable or corrupt storage reads as empty. */
export class BrowserEventRepository implements EventRepository {
  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem">) {}

  async load(): Promise<EventSnapshot | null> {
    try {
      const raw = this.storage.getItem(STATE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { state?: unknown; clockOffsetMs?: unknown };
      const checked = parseEventState(parsed?.state);
      if (!checked.ok) return null;
      const offset =
        typeof parsed.clockOffsetMs === "number" && Number.isFinite(parsed.clockOffsetMs)
          ? parsed.clockOffsetMs
          : 0;
      return { state: checked.state, clockOffsetMs: offset };
    } catch {
      return null;
    }
  }
  async save(snapshot: EventSnapshot) {
    this.storage.setItem(STATE_KEY, JSON.stringify(snapshot));
  }
  async clear() {
    try {
      this.storage.removeItem(STATE_KEY);
      this.storage.removeItem(ACTIVITY_KEY);
    } catch {
      /* storage unavailable */
    }
  }
  async appendActivity(record: ActivityRecord) {
    const all = await this.listActivity();
    all.push(record);
    this.storage.setItem(ACTIVITY_KEY, JSON.stringify(all.slice(-MAX_ACTIVITY)));
  }
  async listActivity(limit = MAX_ACTIVITY): Promise<ActivityRecord[]> {
    try {
      const raw = this.storage.getItem(ACTIVITY_KEY);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list) ? (list as ActivityRecord[]).slice(-limit) : [];
    } catch {
      return [];
    }
  }
}
