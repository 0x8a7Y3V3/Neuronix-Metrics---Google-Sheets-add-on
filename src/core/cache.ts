import { cacheGet, cachePut } from "./effects";
import type { CacheEntry, DatasetId, Step } from "./types";

/** Largest value written under one cache key, in characters. */
export const PART_CHARS = 80_000;
/** Most parts one cached result may use. */
export const MAX_PARTS = 20;

/** Cache key of one ticker's answer; `signature` holds the request options. */
export function cacheKey(dataset: DatasetId, ticker: string, signature = ""): string {
  return `nx2:${dataset}:${ticker}${signature ? `:${signature}` : ""}`;
}

/**
 * Splits a result into cache entries. Small results use one key ("v:" prefix);
 * larger ones store a part count ("p:n") and the parts under key#0..key#n-1.
 * Returns [] when the result is too large to keep.
 */
export function encodeEntries(key: string, data: unknown, ttlSeconds: number): CacheEntry[] {
  const json = JSON.stringify(data);
  if (json === undefined) return [];
  if (json.length + 2 <= PART_CHARS) return [{ key, value: `v:${json}`, ttlSeconds }];
  const parts = Math.ceil(json.length / PART_CHARS);
  if (parts > MAX_PARTS) return [];
  const entries: CacheEntry[] = [{ key, value: `p:${parts}`, ttlSeconds }];
  for (let i = 0; i < parts; i++) {
    entries.push({ key: `${key}#${i}`, value: json.slice(i * PART_CHARS, (i + 1) * PART_CHARS), ttlSeconds });
  }
  return entries;
}

export function* writeCached(key: string, data: unknown, ttlSeconds: number): Step<boolean> {
  const entries = encodeEntries(key, data, ttlSeconds);
  yield* cachePut(entries);
  return entries.length > 0;
}

export type CacheRead = { hit: true; data: unknown } | { hit: false };

/** Reads several cached results, following part pointers. */
export function* readCached(keys: string[]): Step<CacheRead[]> {
  const heads = yield* cacheGet(keys);
  const out: CacheRead[] = keys.map(() => ({ hit: false }));
  const partKeys: string[] = [];
  const partsFor: Array<{ index: number; first: number; count: number }> = [];

  heads.forEach((raw, i) => {
    if (typeof raw !== "string") return;
    if (raw.startsWith("v:")) {
      try {
        out[i] = { hit: true, data: JSON.parse(raw.slice(2)) as unknown };
      } catch {
        // a damaged entry counts as a miss
      }
    } else if (raw.startsWith("p:")) {
      const count = Number(raw.slice(2));
      if (Number.isInteger(count) && count > 0 && count <= MAX_PARTS) {
        partsFor.push({ index: i, first: partKeys.length, count });
        for (let p = 0; p < count; p++) partKeys.push(`${keys[i]}#${p}`);
      }
    }
  });

  if (partKeys.length > 0) {
    const parts = yield* cacheGet(partKeys);
    for (const { index, first, count } of partsFor) {
      const slice = parts.slice(first, first + count);
      if (slice.every((s) => typeof s === "string")) {
        try {
          out[index] = { hit: true, data: JSON.parse(slice.join("")) as unknown };
        } catch {
          // a damaged entry counts as a miss
        }
      }
    }
  }
  return out;
}
