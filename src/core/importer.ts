import { cacheKey, readCached, writeCached } from "./cache";
import { cacheable, chunkSizeFor, getDataset, type DatasetDef, type Options } from "./datasets";
import { cacheGet, fetchAll, now } from "./effects";
import { fetchMany, loadPacer, savePacer } from "./fetcher";
import { requestSignature } from "./options";
import { classifyResponse, datasetRequest, notFoundText, probeRequest } from "./request";
import { buildTable, type TableData, type TickerStatus } from "./table";
import type { DatasetId, Quota, Runtime, Step } from "./types";

export interface ImportRequest {
  dataset: DatasetId;
  tickers: string[];
  /** Checked options (see normalizeOptions); view options included */
  options?: Options;
  /** Ignore recent results in the cache and fetch everything again (refresh) */
  fresh?: boolean;
}

export interface Plan {
  dataset: DatasetId;
  label: string;
  tickers: number;
  cached: number;
  toFetch: number;
  /** Units the import will use */
  units: number;
  chunks: number;
  minutes: number;
  warnings: string[];
}

export interface ChunkResult {
  statuses: TickerStatus[];
  next: number;
  done: boolean;
  fatal?: { code: string; message: string };
  /** Units used by this chunk */
  unitsUsed: number;
  /** Units left, as last reported by the API in this chunk */
  quota?: Quota;
}

function keyFor(ds: DatasetDef, req: ImportRequest): (ticker: string) => string {
  const sig = requestSignature(ds, req.options ?? {});
  return (t) => cacheKey(ds.id, t, sig);
}

export function* planImport(rt: Runtime, req: ImportRequest): Step<Plan> {
  const ds = getDataset(req.dataset);
  if (req.tickers.length === 0) throw new Error("Add at least one ticker.");
  if (req.tickers.length > rt.limits.maxTickers) {
    throw new Error(`An import takes at most ${rt.limits.maxTickers} tickers.`);
  }
  const heads = req.fresh ? [] : yield* cacheGet(req.tickers.map(keyFor(ds, req)));
  const cached = heads.filter((h) => typeof h === "string").length;
  const toFetch = req.tickers.length - cached;
  const warnings: string[] = [];
  const minutes = Math.ceil(toFetch / rt.limits.maxRequestsPerMinute);
  if (minutes > 1) warnings.push(`This takes about ${minutes} minutes because of the API's rate limit.`);
  return {
    dataset: ds.id,
    label: ds.label,
    tickers: req.tickers.length,
    cached,
    toFetch,
    units: toFetch * ds.unitsPerTicker,
    chunks: Math.ceil(req.tickers.length / chunkSizeFor(ds, rt.limits.chunkSize)),
    minutes,
    warnings,
  };
}

/** Fetches one chunk of tickers into the per-user cache and reports their status. */
export function* importChunk(rt: Runtime, req: ImportRequest, offset: number): Step<ChunkResult> {
  const ds = getDataset(req.dataset);
  const slice = req.tickers.slice(offset, offset + chunkSizeFor(ds, rt.limits.chunkSize));
  const keys = slice.map(keyFor(ds, req));
  const statuses: TickerStatus[] = slice.map((ticker) => ({ ticker, status: "not-fetched" }));

  const reads = req.fresh ? keys.map(() => ({ hit: false as const })) : yield* readCached(keys);
  const misses: number[] = [];
  reads.forEach((r, i) => {
    if (r.hit) statuses[i] = { ticker: slice[i] as string, status: "cached" };
    else misses.push(i);
  });

  let fatal: ChunkResult["fatal"];
  let unitsUsed = 0;
  let quota: Quota | undefined;
  if (misses.length > 0) {
    const history = yield* loadPacer();
    const outcomes = yield* fetchMany(
      rt,
      misses.map((i) => datasetRequest(rt.client, rt.key, ds, slice[i] as string, req.options)),
      history,
    );
    yield* savePacer(history);

    for (let j = 0; j < outcomes.length; j++) {
      const i = misses[j] as number;
      const ticker = slice[i] as string;
      const o = outcomes[j];
      if (!o) continue;
      if ((o.kind === "ok" || o.kind === "quota") && o.quota) quota = o.quota;
      if (o.kind === "ok") {
        unitsUsed += o.units ?? ds.unitsPerTicker;
        const kept = yield* writeCached(keys[i] as string, cacheable(ds, o.data), ds.ttlSeconds);
        statuses[i] = kept
          ? { ticker, status: "ok" }
          : { ticker, status: "error", message: "The answer was too large to keep (its units were used)." };
      } else if (o.kind === "not-found") {
        const why = notFoundText(ticker, o);
        statuses[i] = why ? { ticker, status: "not-found", message: why } : { ticker, status: "not-found" };
      } else if (o.kind === "auth" || o.kind === "quota") {
        fatal = { code: o.kind === "auth" ? o.code : "quota", message: o.message };
        statuses[i] = { ticker, status: "not-fetched", message: o.message };
      } else if (o.kind === "error") {
        statuses[i] = { ticker, status: "error", message: o.message };
      } else {
        statuses[i] = { ticker, status: "not-fetched", message: "stopped" };
      }
    }
  }

  const next = offset + slice.length;
  return {
    statuses,
    next,
    done: next >= req.tickers.length || fatal !== undefined,
    fatal,
    unitsUsed,
    ...(quota ? { quota } : {}),
  };
}

/**
 * Builds the final table from the cache. A result the cache has dropped in the
 * meantime is fetched again, which is rare and costs its units once more.
 */
export function* assembleTable(rt: Runtime, req: ImportRequest, statuses: TickerStatus[]): Step<TableData> {
  const ds = getDataset(req.dataset);
  const good = statuses.map((s, i) => (s.status === "ok" || s.status === "cached" ? i : -1)).filter((i) => i >= 0);
  const key = keyFor(ds, req);
  const reads = yield* readCached(good.map((i) => key((statuses[i] as TickerStatus).ticker)));

  const data = new Map<number, unknown>();
  const lost: number[] = [];
  reads.forEach((r, k) => {
    const i = good[k] as number;
    if (r.hit) data.set(i, r.data);
    else lost.push(i);
  });

  const finalStatuses = statuses.slice();
  if (lost.length > 0) {
    const history = yield* loadPacer();
    const outcomes = yield* fetchMany(
      rt,
      lost.map((i) => datasetRequest(rt.client, rt.key, ds, (statuses[i] as TickerStatus).ticker, req.options)),
      history,
    );
    yield* savePacer(history);
    outcomes.forEach((o, k) => {
      const i = lost[k] as number;
      const ticker = (statuses[i] as TickerStatus).ticker;
      if (o.kind === "ok") data.set(i, o.data);
      else finalStatuses[i] = { ticker, status: "error", message: "Could not be read again; run the import again." };
    });
  }

  const t = yield* now();
  return buildTable(ds, finalStatuses.map((status, i) => ({ status, data: data.get(i) })), t, req.options);
}

export interface ConnectionCheck {
  ok: boolean;
  message: string;
  quota?: Quota;
}

function unitsLeft(q: Quota | undefined): string {
  return q ? ` ${q.remaining.toLocaleString("en-US")} units left this month.` : "";
}

/** One request that tells whether the key is accepted. */
export function* testConnection(rt: Runtime): Step<ConnectionCheck> {
  const [res] = yield* fetchAll([probeRequest(rt.client, rt.key)]);
  const o = classifyResponse(res ?? { status: 0, headers: {}, body: "" }, rt.key);
  switch (o.kind) {
    case "ok":
      return { ok: true, message: `Connected. The key was accepted.${unitsLeft(o.quota)}`, ...(o.quota ? { quota: o.quota } : {}) };
    case "not-found":
      return { ok: true, message: "Connected. The key was accepted." };
    case "quota":
      return { ok: true, message: "Connected, but this key does not have enough units left this month." };
    case "auth":
      return { ok: false, message: o.message };
    case "retry":
      return o.reason === "rate-limit"
        ? { ok: true, message: "Connected, but the API is rate limiting this key right now." }
        : { ok: false, message: "Could not reach the API. Try again in a minute." };
    case "error":
      return { ok: false, message: o.message };
  }
}
