// Carries out the core's effects with Apps Script services.
import type { CacheEntry, Effect, HttpRequest, HttpResponse } from "../core";

const MAX_SLEEP_MS = 60_000;

function toFetchParams(r: HttpRequest): GoogleAppsScript.URL_Fetch.URLFetchRequest {
  return {
    url: r.url,
    method: "get",
    headers: r.headers,
    muteHttpExceptions: true,
    // Never follow redirects: a redirect could carry the key to another host.
    followRedirects: false,
    validateHttpsCertificates: true,
  };
}

function toResponse(res: GoogleAppsScript.URL_Fetch.HTTPResponse): HttpResponse {
  const raw = res.getHeaders() as Record<string, unknown>;
  const headers: Record<string, string> = {};
  for (const k of Object.keys(raw)) headers[k] = String(raw[k]);
  return { status: res.getResponseCode(), headers, body: res.getContentText() };
}

function fetchAll(requests: HttpRequest[]): HttpResponse[] {
  try {
    return UrlFetchApp.fetchAll(requests.map(toFetchParams)).map(toResponse);
  } catch {
    // fetchAll throws if any request fails outright; retry one by one so the
    // others still count, and report the failures as network errors.
    return requests.map((r) => {
      try {
        return toResponse(UrlFetchApp.fetch(r.url, toFetchParams(r)));
      } catch {
        return { status: 0, headers: {}, body: "" };
      }
    });
  }
}

function cacheGet(keys: string[]): Array<string | null> {
  const cache = CacheService.getUserCache();
  if (!cache) return keys.map(() => null);
  const found = cache.getAll(keys);
  return keys.map((k) => found[k] ?? null);
}

function cachePut(entries: CacheEntry[]): void {
  const cache = CacheService.getUserCache();
  if (!cache) return;
  const byTtl = new Map<number, Record<string, string>>();
  for (const e of entries) {
    const group = byTtl.get(e.ttlSeconds) ?? {};
    group[e.key] = e.value;
    byTtl.set(e.ttlSeconds, group);
  }
  byTtl.forEach((values, ttl) => {
    try {
      cache.putAll(values, ttl);
    } catch {
      // the cache is best effort; a failed write only costs a refetch later
    }
  });
}

export function handleEffect(effect: Effect): unknown {
  switch (effect.kind) {
    case "now":
      return Date.now();
    case "sleep":
      Utilities.sleep(Math.max(0, Math.min(effect.ms, MAX_SLEEP_MS)));
      return undefined;
    case "http":
      return fetchAll(effect.requests);
    case "cache-get":
      return cacheGet(effect.keys);
    case "cache-put":
      cachePut(effect.entries);
      return undefined;
  }
}
