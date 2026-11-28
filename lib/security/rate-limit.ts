// Tiny in-memory fixed-window rate limiter for the public evaluator routes. Per server instance only: it is a safety net against
// accidental loops, not a distributed abuse defence.

const windows = new Map<string, { start: number; count: number }>();

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): boolean {
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    if (windows.size > 5000) windows.clear();
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  w.count += 1;
  return w.count <= limit;
}

export function clientKey(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for");
  return (forwarded?.split(",")[0] ?? headers.get("x-real-ip") ?? "local").trim().slice(0, 64);
}

export function resetRateLimits(): void {
  windows.clear();
}
