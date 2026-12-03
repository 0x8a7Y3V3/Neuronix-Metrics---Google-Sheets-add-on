/**
 * How long to wait before sending `count` more requests so that no more than
 * `limit` are sent in any rolling window. `history` holds the send times (ms).
 */
export function delayBeforeSending(
  history: readonly number[],
  nowMs: number,
  count: number,
  limit: number,
  windowMs = 60_000,
): number {
  const want = Math.min(count, limit);
  const recent = history.filter((t) => t > nowMs - windowMs).sort((a, b) => a - b);
  const excess = recent.length + want - limit;
  if (excess <= 0) return 0;
  const blocking = recent[excess - 1];
  if (blocking === undefined) return 0;
  return Math.max(0, blocking + windowMs - nowMs + 1);
}

export function pruneHistory(history: readonly number[], nowMs: number, windowMs = 60_000): number[] {
  return history.filter((t) => t > nowMs - windowMs);
}

export function backoffMs(attempt: number, baseMs: number, maxMs: number): number {
  return Math.min(maxMs, baseMs * 2 ** attempt);
}
