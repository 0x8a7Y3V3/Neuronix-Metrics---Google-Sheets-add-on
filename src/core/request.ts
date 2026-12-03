import type { ClientConfig, HttpRequest, HttpResponse, Outcome } from "./types";
import type { DatasetDef } from "./datasets";

export function authHeaderValue(cfg: ClientConfig, key: string): string {
  return cfg.authScheme ? `${cfg.authScheme} ${key}` : key;
}

export function buildRequest(cfg: ClientConfig, key: string, path: string): HttpRequest {
  return {
    method: "GET",
    url: `${cfg.origin}${cfg.basePath}${path}`,
    headers: { Accept: "application/json", [cfg.authHeader]: authHeaderValue(cfg, key) },
  };
}

export function datasetRequest(cfg: ClientConfig, key: string, dataset: DatasetDef, ticker: string): HttpRequest {
  return buildRequest(cfg, key, `/companies/${encodeURIComponent(ticker)}/${dataset.segment}`);
}

/** A cheap request used to check that a key is accepted. */
export function probeRequest(cfg: ClientConfig, key: string): HttpRequest {
  return buildRequest(cfg, key, `/companies/${encodeURIComponent("AAPL")}`);
}

/** Removes the key from any text before it can be shown or stored. */
export function redact(text: string, key: string): string {
  return key.length >= 4 ? text.split(key).join("[key]") : text;
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const k of Object.keys(headers)) if (k.toLowerCase() === lower) return headers[k];
  return undefined;
}

function retryAfterMs(res: HttpResponse): number | undefined {
  const v = headerValue(res.headers, "retry-after");
  if (v === undefined) return undefined;
  const seconds = Number(v);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.min(seconds, 60) * 1000;
}

function messageFrom(body: string, key: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object") {
      const o = parsed as Record<string, unknown>;
      for (const field of ["detail", "error", "message"]) {
        const v = o[field];
        if (typeof v === "string" && v) return redact(v, key).slice(0, 200);
      }
    }
  } catch {
    // not JSON
  }
  return "";
}

/** Turns an HTTP answer into what the importer should do next. */
export function classifyResponse(res: HttpResponse, key: string): Outcome {
  const s = res.status;
  if (s >= 200 && s < 300) {
    try {
      return { kind: "ok", data: JSON.parse(res.body) as unknown };
    } catch {
      return { kind: "error", code: "bad-response", message: "The answer was not valid JSON." };
    }
  }
  const message = messageFrom(res.body, key);
  if (s === 401) return { kind: "auth", code: "unauthorized", message: message || "The API key was not accepted." };
  if (s === 403) return { kind: "auth", code: "forbidden", message: message || "The API key may not read this data." };
  if (s === 402) return { kind: "quota", message: message || "The plan's units are used up." };
  if (s === 404) return { kind: "not-found" };
  if (s === 429) return { kind: "retry", reason: "rate-limit", retryAfterMs: retryAfterMs(res) };
  if (s === 0) return { kind: "retry", reason: "network" };
  if (s >= 500) return { kind: "retry", reason: "server", retryAfterMs: retryAfterMs(res) };
  return { kind: "error", code: `http-${s}`, message: message || `The API answered with status ${s}.` };
}
