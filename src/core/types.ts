// Shared types for the core. Nothing in src/core touches Google services, the
// browser or the network: all I/O is described as an Effect and carried out by
// whichever host runs the work.

export type Cell = string | number | boolean | null;

export type DatasetId =
  | "quote"
  | "history"
  | "overview"
  | "ratios"
  | "financials"
  | "valuation"
  | "valuation-v2"
  | "score"
  | "forecast"
  | "fundamental-forecast"
  | "news"
  | "sentiment"
  | "research";

export interface ClientConfig {
  /** Origin of the API, for example https://api.example.com */
  origin: string;
  /** Path prefix, for example /api/v1 */
  basePath: string;
  /** Header that carries the key */
  authHeader: string;
  /** Scheme placed before the key; empty means the bare key */
  authScheme: string;
}

export interface Limits {
  /** Stay below the API's per-key request limit */
  maxRequestsPerMinute: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  /** Requests sent together in one batch */
  batchSize: number;
  /** Tickers handled per chunk of an import */
  chunkSize: number;
  /** Most tickers accepted in one import */
  maxTickers: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxRequestsPerMinute: 100,
  maxRetries: 3,
  baseBackoffMs: 1000,
  maxBackoffMs: 20000,
  batchSize: 10,
  chunkSize: 10,
  maxTickers: 200,
};

export interface HttpRequest {
  method: "GET";
  url: string;
  headers: Record<string, string>;
}

export interface HttpResponse {
  /** 0 means the request never got an answer (network failure) */
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface CacheEntry {
  key: string;
  value: string;
  ttlSeconds: number;
}

export type Effect =
  | { kind: "http"; requests: HttpRequest[] }
  | { kind: "sleep"; ms: number }
  | { kind: "now" }
  | { kind: "cache-get"; keys: string[] }
  | { kind: "cache-put"; entries: CacheEntry[] };

/** A piece of work that asks its host to perform effects. */
export type Step<T> = Generator<Effect, T, unknown>;

export interface Runtime {
  client: ClientConfig;
  /** The user's API key. Never logged, never returned. */
  key: string;
  limits: Limits;
}

export interface Quota {
  /** Units left this period, as the API reported it */
  remaining: number;
  /** When the period resets (ISO time), if reported */
  reset?: string;
}

export type Outcome =
  | { kind: "ok"; data: unknown; quota?: Quota; /** units the API says it charged */ units?: number }
  | { kind: "not-found"; code?: string; message?: string }
  | { kind: "auth"; code: "unauthorized" | "forbidden"; message: string }
  | { kind: "quota"; message: string; quota?: Quota }
  | { kind: "retry"; reason: "rate-limit" | "server"; retryAfterMs?: number }
  | { kind: "error"; code: string; message: string };
