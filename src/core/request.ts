import type { ClientConfig, HttpRequest, HttpResponse, Outcome, Quota } from "./types";
import type { DatasetDef, Options } from "./datasets";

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

export function datasetRequest(
  cfg: ClientConfig,
  key: string,
  dataset: DatasetDef,
  ticker: string,
  opts: Options = {},
): HttpRequest {
  return buildRequest(cfg, key, dataset.path(ticker, opts));
}

/** A cheap request (one unit) used to check that a key is accepted. */
export function probeRequest(cfg: ClientConfig, key: string): HttpRequest {
  return buildRequest(cfg, key, "/companies/AAPL/");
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

interface ErrorInfo {
  code: string;
  message: string;
  retryable?: boolean;
}

/** Reads the error details the API sends, in either the nested or the flat form. */
function errorInfo(body: string, key: string): ErrorInfo {
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object") {
      const o = parsed as Record<string, unknown>;
      const nested = o.error && typeof o.error === "object" ? (o.error as Record<string, unknown>) : null;
      const code = nested && typeof nested.code === "string" ? nested.code : "";
      const retryable = nested && typeof nested.retryable === "boolean" ? nested.retryable : undefined;
      const candidates = [nested?.message, o.detail, o.error, o.message];
      const text = candidates.find((v): v is string => typeof v === "string" && v.length > 0) ?? "";
      return { code, message: redact(text, key).slice(0, 200), retryable };
    }
  } catch {
    // not JSON
  }
  return { code: "", message: "" };
}

/** Units left, from the API's quota headers, when it sends them. */
export function quotaFrom(res: HttpResponse): Quota | undefined {
  const remaining = Number(headerValue(res.headers, "x-neuronix-quota-remaining"));
  if (headerValue(res.headers, "x-neuronix-quota-remaining") === undefined || !Number.isFinite(remaining)) return undefined;
  const reset = headerValue(res.headers, "x-neuronix-quota-reset");
  return reset ? { remaining, reset } : { remaining };
}

/** Units the API says this call cost, when it sends the header. */
export function unitsChargedFrom(res: HttpResponse): number | undefined {
  const raw = headerValue(res.headers, "x-neuronix-units-charged");
  const n = Number(raw);
  return raw === undefined || raw === "" || !Number.isFinite(n) || n < 0 ? undefined : n;
}

/**
 * What to show for a ticker the API did not find: an empty date range, the
 * API's own message (newer versions suggest the dash form, as in BRK-B), or
 * that suggestion when an older version sends no message.
 */
export function notFoundText(ticker: string, o: { code?: string; message?: string }): string | undefined {
  if (o.code === "HISTORY_UNAVAILABLE") return "no prices in this date range";
  if (o.message) return o.message.slice(0, 160);
  if (ticker.includes(".")) return `try ${ticker.replace(/\./g, "-")}`;
  return undefined;
}

/** Turns an HTTP answer into what the importer should do next. */
export function classifyResponse(res: HttpResponse, key: string): Outcome {
  const s = res.status;
  const quota = quotaFrom(res);
  if (s >= 200 && s < 300) {
    try {
      const data = JSON.parse(res.body) as unknown;
      const units = unitsChargedFrom(res);
      return { kind: "ok", data, ...(quota ? { quota } : {}), ...(units !== undefined ? { units } : {}) };
    } catch {
      return { kind: "error", code: "bad-response", message: "The answer was not valid JSON." };
    }
  }
  const info = errorInfo(res.body, key);
  const message = info.message;
  if (s === 401) return { kind: "auth", code: "unauthorized", message: message || "The API key was not accepted." };
  if (s === 403) return { kind: "auth", code: "forbidden", message: message || "The API key may not read this data." };
  const quotaOut = (): Outcome => ({
    kind: "quota",
    message: message || "This key does not have enough units left this month.",
    ...(quota ? { quota } : {}),
  });
  if (s === 402) return quotaOut();
  if (s === 404) {
    return { kind: "not-found", ...(info.code ? { code: info.code } : {}), ...(message ? { message } : {}) };
  }
  if (s === 429) {
    if (info.code === "API_QUOTA_EXHAUSTED" || info.retryable === false) return quotaOut();
    return { kind: "retry", reason: "rate-limit", retryAfterMs: retryAfterMs(res) };
  }
  // No answer (a timeout or a dropped connection): the API may still have run
  // and billed the call, so it is never sent again automatically.
  if (s === 0) {
    return {
      kind: "error",
      code: "no-answer",
      message: "No answer from the API in time. It may still have counted the call, so it was not sent again.",
    };
  }
  if (s >= 500) return { kind: "retry", reason: "server", retryAfterMs: retryAfterMs(res) };
  return { kind: "error", code: `http-${s}`, message: message || `The API answered with status ${s}.` };
}
