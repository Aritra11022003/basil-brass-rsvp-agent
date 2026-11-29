import type { ActivityRecord, EventRepository, EventSnapshot } from "./types";

export const MAX_ACTIVITY = 300;

/** In-memory adapter: used by tests and by any server code that has no storage. Copies on the way in and out so callers cannot mutate stored data. */
export class InMemoryEventRepository implements EventRepository {
  private snapshot: EventSnapshot | null = null;
  private activity: ActivityRecord[] = [];

  async load() {
    return this.snapshot ? structuredClone(this.snapshot) : null;
  }
  async save(snapshot: EventSnapshot) {
    this.snapshot = structuredClone(snapshot);
  }
  async clear() {
    this.snapshot = null;
    this.activity = [];
  }
  async appendActivity(record: ActivityRecord) {
    this.activity.push(structuredClone(record));
    if (this.activity.length > MAX_ACTIVITY)
      this.activity.splice(0, this.activity.length - MAX_ACTIVITY);
  }
  async listActivity(limit = MAX_ACTIVITY) {
    return structuredClone(this.activity.slice(-limit));
  }
}
