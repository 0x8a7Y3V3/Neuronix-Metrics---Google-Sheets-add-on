import type { CacheEntry, Effect, HttpRequest, HttpResponse, Step } from "./types";

export function* fetchAll(requests: HttpRequest[]): Step<HttpResponse[]> {
  return (yield { kind: "http", requests }) as HttpResponse[];
}

export function* sleep(ms: number): Step<void> {
  yield { kind: "sleep", ms };
}

export function* now(): Step<number> {
  return (yield { kind: "now" }) as number;
}

export function* cacheGet(keys: string[]): Step<Array<string | null>> {
  if (keys.length === 0) return [];
  return (yield { kind: "cache-get", keys }) as Array<string | null>;
}

export function* cachePut(entries: CacheEntry[]): Step<void> {
  if (entries.length === 0) return;
  yield { kind: "cache-put", entries };
}

/** Runs a step to the end, answering each effect synchronously (Apps Script). */
export function runSync<T>(step: Step<T>, handle: (effect: Effect) => unknown): T {
  let r = step.next();
  while (!r.done) r = step.next(handle(r.value));
  return r.value;
}

/** Runs a step to the end, answering each effect asynchronously (browsers, Node). */
export async function runAsync<T>(
  step: Step<T>,
  handle: (effect: Effect) => unknown | Promise<unknown>,
): Promise<T> {
  let r = step.next();
  while (!r.done) r = step.next(await handle(r.value));
  return r.value;
}
