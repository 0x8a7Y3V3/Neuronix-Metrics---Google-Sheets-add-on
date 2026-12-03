import { cacheGet, cachePut, fetchAll, now, sleep } from "./effects";
import { backoffMs, delayBeforeSending, pruneHistory } from "./pacing";
import { classifyResponse } from "./request";
import type { HttpRequest, Outcome, Runtime, Step } from "./types";

export type FetchOutcome = Exclude<Outcome, { kind: "retry" }> | { kind: "aborted" };

type RetryOutcome = Extract<Outcome, { kind: "retry" }>;

const PACER_KEY = "nx1:pacer";

/** Send times of recent requests, kept briefly so pacing spans several runs. */
export function* loadPacer(): Step<number[]> {
  const [raw] = yield* cacheGet([PACER_KEY]);
  if (typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === "number") : [];
  } catch {
    return [];
  }
}

export function* savePacer(history: number[]): Step<void> {
  const t = yield* now();
  yield* cachePut([{ key: PACER_KEY, value: JSON.stringify(pruneHistory(history, t)), ttlSeconds: 120 }]);
}

function retryFailure(r: RetryOutcome | undefined): FetchOutcome {
  if (r?.reason === "rate-limit") {
    return { kind: "error", code: "rate-limited", message: "Still rate limited after retries." };
  }
  if (r?.reason === "network") {
    return { kind: "error", code: "network", message: "Could not reach the API." };
  }
  return { kind: "error", code: "server-error", message: "The API kept failing; try again later." };
}

/**
 * Sends requests in paced batches and retries rate-limit, server and network
 * failures with backoff. A rejected key or used-up units stops everything;
 * requests not sent by then come back as "aborted". `history` is updated in place.
 */
export function* fetchMany(rt: Runtime, requests: HttpRequest[], history: number[]): Step<FetchOutcome[]> {
  const { limits } = rt;
  const results: Array<FetchOutcome | undefined> = requests.map(() => undefined);
  const lastRetry: Array<RetryOutcome | undefined> = requests.map(() => undefined);
  let pending = requests.map((_, i) => i);
  let fatal = false;

  for (let attempt = 0; pending.length > 0 && !fatal; attempt++) {
    const again: number[] = [];
    let hintMs = 0;
    for (let start = 0; start < pending.length && !fatal; start += limits.batchSize) {
      const batch = pending.slice(start, start + limits.batchSize);
      let t = yield* now();
      const wait = delayBeforeSending(history, t, batch.length, limits.maxRequestsPerMinute);
      if (wait > 0) {
        yield* sleep(wait);
        t += wait;
      }
      for (let k = 0; k < batch.length; k++) history.push(t);
      const responses = yield* fetchAll(batch.map((i) => requests[i] as HttpRequest));
      batch.forEach((idx, j) => {
        const res = responses[j] ?? { status: 0, headers: {}, body: "" };
        const outcome = classifyResponse(res, rt.key);
        if (outcome.kind === "retry") {
          again.push(idx);
          lastRetry[idx] = outcome;
          if (outcome.retryAfterMs) hintMs = Math.max(hintMs, outcome.retryAfterMs);
        } else {
          results[idx] = outcome;
          if (outcome.kind === "auth" || outcome.kind === "quota") fatal = true;
        }
      });
    }
    if (fatal || again.length === 0 || attempt >= limits.maxRetries) break;
    yield* sleep(Math.max(hintMs, backoffMs(attempt, limits.baseBackoffMs, limits.maxBackoffMs)));
    pending = again;
  }

  return results.map((r, i) => r ?? (fatal ? { kind: "aborted" } : retryFailure(lastRetry[i])));
}
