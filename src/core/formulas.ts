// The logic behind the cell formulas (custom functions). A formula fetches
// through the same paced, cached path as the sidebar, but with tighter limits,
// because Google stops a custom function after 30 seconds.
import { readCached, writeCached, cacheKey } from "./cache";
import { cacheable, getDataset, type DatasetDef, type Options } from "./datasets";
import { fetchMany, loadPacer, savePacer } from "./fetcher";
import type { FlatTable } from "./flatten";
import { requestSignature } from "./options";
import { datasetRequest, notFoundText } from "./request";
import type { Cell, Limits, Runtime, Step } from "./types";

/** Most tickers one formula may ask for. */
export const FORMULA_MAX_TICKERS = 50;

/** Limits that keep one formula well inside Google's 30-second limit. */
export const FORMULA_LIMITS: Partial<Limits> = { maxRetries: 1, baseBackoffMs: 1000, maxBackoffMs: 3000 };

/** Fields answered by the quote dataset when a formula names no dataset. */
export const QUOTE_FIELDS = [
  "price",
  "currency",
  "observed_at",
  "retrieved_at",
  "exchange_timezone",
  "trading_session",
  "source",
];

export function defaultDatasetFor(field: string): DatasetDef {
  return getDataset(QUOTE_FIELDS.includes(field.trim().toLowerCase()) ? "quote" : "ratios");
}

export type FormulaFetch = { ticker: string; ok: true; data: unknown } | { ticker: string; ok: false; message: string };

export class FormulaError extends Error {}

/**
 * Fetches one answer per ticker, from the cache when possible. A rejected key
 * or used-up units throws a FormulaError; other failures are per ticker.
 */
export function* fetchForFormula(rt: Runtime, ds: DatasetDef, tickers: string[], opts: Options): Step<FormulaFetch[]> {
  const sig = requestSignature(ds, opts);
  const keys = tickers.map((t) => cacheKey(ds.id, t, sig));
  const reads = yield* readCached(keys);
  const out: FormulaFetch[] = tickers.map((ticker) => ({ ticker, ok: false, message: "not fetched" }));
  const misses: number[] = [];
  reads.forEach((r, i) => {
    if (r.hit) out[i] = { ticker: tickers[i] as string, ok: true, data: r.data };
    else misses.push(i);
  });
  if (misses.length === 0) return out;
  if (ds.slow) {
    throw new FormulaError(
      `the first ${ds.label.toLowerCase()} fetch can take longer than the 30 seconds Google allows a formula. ` +
        `Import ${ds.label.toLowerCase()} for ${misses.map((i) => tickers[i]).join(", ")} once from Neuronix Metrics > Import data; ` +
        "this formula then reads that copy for 6 hours.",
    );
  }

  const history = yield* loadPacer();
  const outcomes = yield* fetchMany(
    rt,
    misses.map((i) => datasetRequest(rt.client, rt.key, ds, tickers[i] as string, opts)),
    history,
  );
  yield* savePacer(history);

  for (let j = 0; j < outcomes.length; j++) {
    const i = misses[j] as number;
    const ticker = tickers[i] as string;
    const o = outcomes[j];
    if (!o) continue;
    if (o.kind === "auth" || o.kind === "quota") throw new FormulaError(o.message);
    if (o.kind === "ok") {
      yield* writeCached(keys[i] as string, cacheable(ds, o.data), ds.ttlSeconds);
      out[i] = { ticker, ok: true, data: o.data };
    } else if (o.kind === "not-found") {
      const why = notFoundText(ticker, o);
      out[i] = { ticker, ok: false, message: why ? `not found: ${why}` : "not found" };
    } else if (o.kind === "error") {
      out[i] = { ticker, ok: false, message: o.message };
    }
  }
  return out;
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Finds a field in a one-row table: by exact name, then ignoring case, then by
 * the last part of a dotted name when that is unambiguous.
 */
export function pickField(t: FlatTable, field: string): { found: true; value: Cell } | { found: false; suggestions: string[] } {
  const row = t.rows[0] ?? {};
  const want = norm(field);
  const exact = t.columns.find((c) => c === field) ?? t.columns.find((c) => norm(c) === want);
  if (exact !== undefined) return { found: true, value: row[exact] ?? null };
  const tails = t.columns.filter((c) => norm(c.split(".").pop() ?? "") === want);
  if (tails.length === 1) return { found: true, value: row[tails[0] as string] ?? null };
  return { found: false, suggestions: t.columns.slice(0, 12) };
}

/** Text from the API, made safe to return from a formula (control characters out, length capped). */
export function formulaCell(v: Cell): Cell {
  if (typeof v !== "string") return v;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return s.length > 2000 ? `${s.slice(0, 2000)}…` : s;
}
