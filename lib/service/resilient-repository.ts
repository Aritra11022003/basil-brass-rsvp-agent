import { InMemoryEventRepository } from "./memory-repository";
import type { ActivityRecord, EventRepository, EventSnapshot } from "./types";

/**
 * Wraps a primary adapter (browser storage) with an in-memory copy, so the application keeps working when storage is full or blocked.
 * `failed` turns true after the first primary write error so the interface can warn that a reload would lose the event.
 */
export class ResilientEventRepository implements EventRepository {
  private readonly memory = new InMemoryEventRepository();
  private hasMemory = false;
  failed = false;
  constructor(
    private readonly primary: EventRepository,
    private readonly onFailure?: (failed: boolean) => void,
  ) {}

  private note(failed: boolean) {
    if (failed !== this.failed) {
      this.failed = failed;
      this.onFailure?.(failed);
    }
  }

  async load() {
    if (this.hasMemory) return this.memory.load();
    return this.primary.load();
  }
  async save(snapshot: EventSnapshot) {
    await this.memory.save(snapshot);
    this.hasMemory = true;
    try {
      await this.primary.save(snapshot);
      this.note(false);
    } catch {
      this.note(true);
    }
  }
  async clear() {
    await this.memory.clear();
    this.hasMemory = false;
    await this.primary.clear();
  }
  async appendActivity(record: ActivityRecord) {
    await this.memory.appendActivity(record);
    try {
      await this.primary.appendActivity(record);
    } catch {
      this.note(true);
    }
  }
  async listActivity(limit?: number) {
    const fromMemory = await this.memory.listActivity(limit);
    return fromMemory.length > 0 || this.hasMemory ? fromMemory : this.primary.listActivity(limit);
  }
}
