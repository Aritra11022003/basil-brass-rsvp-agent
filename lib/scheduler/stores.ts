import type { AuditEntry, AuditLog, Job, JobStore } from "./types";

export class InMemoryJobStore implements JobStore {
  private rows = new Map<string, Job>();
  async insertIfAbsent(j: Job) {
    if (this.rows.has(j.key)) return false;
    this.rows.set(j.key, structuredClone(j));
    return true;
  }
  async get(key: string) {
    const j = this.rows.get(key);
    return j ? structuredClone(j) : null;
  }
  async claimDue(now: number, leaseMs: number, limit: number) {
    const due = [...this.rows.values()]
      .filter(
        (j) =>
          (j.state === "pending" && j.runAt <= now) ||
          (j.state === "running" && j.leaseUntil <= now),
      )
      .sort((a, b) => a.runAt - b.runAt || a.key.localeCompare(b.key))
      .slice(0, limit);
    return due.map((j) => {
      const claimed: Job = {
        ...j,
        state: "running",
        attempts: j.attempts + 1,
        leaseUntil: now + leaseMs,
        updatedAt: now,
      };
      this.rows.set(j.key, claimed);
      return structuredClone(claimed);
    });
  }
  async put(j: Job) {
    this.rows.set(j.key, structuredClone(j));
  }
  async list(eventId: string) {
    return [...this.rows.values()]
      .filter((j) => j.eventId === eventId)
      .map((j) => structuredClone(j));
  }
}

export class InMemoryAuditLog implements AuditLog {
  private entries: AuditEntry[] = [];
  async append(e: AuditEntry) {
    this.entries.push(Object.freeze({ ...e }));
  }
  async list(eventId?: string) {
    return this.entries.filter((e) => !eventId || e.eventId === eventId).map((e) => ({ ...e }));
  }
}
