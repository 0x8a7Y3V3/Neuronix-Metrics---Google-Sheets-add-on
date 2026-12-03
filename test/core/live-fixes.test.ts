// Fixes for what the first live test found: large financials answers, slow
// first calls and calls that get no answer. All data below is made up.
import { describe, expect, it } from "vitest";
import {
  FormulaError,
  cacheKey,
  encodeEntries,
  fetchForFormula,
  fetchMany,
  getDataset,
  importChunk,
  planImport,
  runSync,
} from "../../src/core";
import { FakeHost, json, runtime } from "../helpers/fakeHost";

const fin = getDataset("financials");

/** A financials answer shaped like the API's, with every field the API sends. */
function bigFinancials(periods: number, metrics: number) {
  const obs = (p: number, m: number) => ({
    period_end: `${2000 + p}-12-31`,
    period_start: `${2000 + p}-01-01`,
    fiscal_year: 2000 + p,
    fiscal_period: "FY",
    value: p * 1000 + m,
    unit: "USD",
    form: "10-K",
    filed_at: `${2001 + p}-02-15T00:00:00Z`,
    accession: `0000000000-${String(p).padStart(2, "0")}-${String(m).padStart(6, "0")}`,
    label: `Line item number ${m} for the period`,
  });
  const statement = (name: string) => ({
    statement: name,
    label: `${name} statement`,
    metrics: Array.from({ length: metrics }, (_, m) => ({
      key: `${name}_item_${m}`,
      label: `Line item ${m}`,
      description: "A made-up description that the table never shows, repeated to add bulk.".repeat(2),
      observations: Array.from({ length: periods }, (_, p) => obs(p, m)),
    })),
  });
  const list = ["income", "balance", "cash_flow"].map(statement);
  return { schema_version: 1, data: { annual: list, quarterly: list }, meta: { request_id: "x" } };
}

describe("large financials answers", () => {
  it("are cached in a trimmed form that gives the same tables", () => {
    const body = bigFinancials(25, 60);
    const full = JSON.stringify(body).length;
    expect(full).toBeGreaterThan(1_600_000); // larger than the cache took before
    const compact = fin.compact?.(body);
    expect(JSON.stringify(compact).length).toBeLessThan(full / 3);
    for (const period of ["annual", "quarterly"]) {
      expect(fin.shape(compact, { period })).toEqual(fin.shape(body, { period }));
    }
    expect(encodeEntries("k", compact, 60).length).toBeGreaterThan(0);
  });

  it("are imported and kept by the sidebar", () => {
    const host = new FakeHost(() => json(200, bigFinancials(25, 60)));
    const out = runSync(importChunk(runtime(), { dataset: "financials", tickers: ["AAA"] }, 0), host.handle);
    expect(out.statuses).toEqual([{ ticker: "AAA", status: "ok" }]);
  });
});

describe("slow first calls", () => {
  it("are fetched five tickers at a time by the sidebar", () => {
    const tickers = ["A", "B", "C", "D", "E", "F", "G"];
    const plan = runSync(planImport(runtime(), { dataset: "financials", tickers }), new FakeHost().handle);
    expect(plan.chunks).toBe(2);
    const first = runSync(importChunk(runtime(), { dataset: "financials", tickers }, 0), new FakeHost(() => json(404, {})).handle);
    expect(first.next).toBe(5);
  });

  it("are never made from a formula, which points to the sidebar instead", () => {
    const host = new FakeHost(() => json(200, {}));
    expect(() => runSync(fetchForFormula(runtime(), fin, ["AAA"], {}), host.handle)).toThrow(FormulaError);
    expect(() => runSync(fetchForFormula(runtime(), fin, ["AAA"], {}), host.handle)).toThrow("Import data");
    expect(host.sent).toHaveLength(0);
    host.cache.set(cacheKey("financials", "AAA"), 'v:{"annual":[]}');
    expect(runSync(fetchForFormula(runtime(), fin, ["AAA"], {}), host.handle)).toEqual([
      { ticker: "AAA", ok: true, data: { annual: [] } },
    ]);
  });
});

describe("calls that get no answer", () => {
  it("are not sent again, since the API may have billed them", () => {
    const host = new FakeHost(() => ({ status: 0, headers: {}, body: "" }));
    const req = { method: "GET" as const, url: "https://api.example.com/x", headers: {} };
    const [out] = runSync(fetchMany(runtime(), [req], []), host.handle);
    expect(host.sent).toHaveLength(1);
    expect(host.sleeps).toEqual([]);
    expect(out).toMatchObject({ kind: "error", code: "no-answer" });
  });
});

describe("answers added to the API in December 2026", () => {
  const ratios = { dataset: "ratios" as const, tickers: ["BRK.B", "NOPE"] };

  it("show the API's hint for unknown and dot-form tickers", () => {
    const host = new FakeHost((r) =>
      r.url.includes("BRK.B")
        ? json(404, { schema_version: 1, error: { code: "TICKER_NOT_FOUND", message: "Unknown ticker BRK.B. Did you mean BRK-B?", retryable: false } })
        : json(404, { schema_version: 1, error: { code: "TICKER_NOT_FOUND", message: "Unknown ticker NOPE.", retryable: false } }),
    );
    const out = runSync(importChunk(runtime(), ratios, 0), host.handle);
    expect(out.statuses).toEqual([
      { ticker: "BRK.B", status: "not-found", message: "Unknown ticker BRK.B. Did you mean BRK-B?" },
      { ticker: "NOPE", status: "not-found", message: "Unknown ticker NOPE." },
    ]);
    expect(out.unitsUsed).toBe(0);
    expect(host.sent).toHaveLength(2); // not retried
  });

  it("still suggest the dash form when an older API sends no message", () => {
    const host = new FakeHost(() => json(404, {}));
    const out = runSync(importChunk(runtime(), ratios, 0), host.handle);
    expect(out.statuses[0]).toEqual({ ticker: "BRK.B", status: "not-found", message: "try BRK-B" });
    expect(out.statuses[1]).toEqual({ ticker: "NOPE", status: "not-found" });
  });

  it("say when a date range has no prices", () => {
    const host = new FakeHost(() => json(404, { error: { code: "HISTORY_UNAVAILABLE", message: "No history for that range." } }));
    const req = { dataset: "history" as const, tickers: ["AAA"], options: { start: "2024-12-25", end: "2024-12-26" } };
    const out = runSync(importChunk(runtime(), req, 0), host.handle);
    expect(out.statuses[0]).toEqual({ ticker: "AAA", status: "not-found", message: "no prices in this date range" });
  });

  it("count units from the API's header, so a free answer costs nothing", () => {
    const empty = { schema_version: 1, data: { annual: [], quarterly: [{ statement: "income", metrics: [{ key: "revenue", observations: [{ period_end: "2025-03-31", value: 5 }] }] }] }, meta: {} };
    const host = new FakeHost(() => json(200, empty, { "X-Neuronix-Units-Charged": "0" }));
    const out = runSync(importChunk(runtime(), { dataset: "financials", tickers: ["AAA"] }, 0), host.handle);
    expect(out.unitsUsed).toBe(0);
    const noHeader = runSync(importChunk(runtime(), { dataset: "financials", tickers: ["BBB"] }, 0), new FakeHost(() => json(200, empty)).handle);
    expect(noHeader.unitsUsed).toBe(3);
  });

  it("say there are no annual statements and point to Quarterly", () => {
    const quarterlyOnly = { annual: [], quarterly: [{ statement: "income", metrics: [{ key: "revenue", observations: [{ period_end: "2025-03-31", value: 5 }] }] }] };
    const annual = fin.shape({ schema_version: 1, data: quarterlyOnly, meta: {} }, { period: "annual" });
    expect(annual).toEqual({ columns: [], rows: [], note: "no annual statements; try Quarterly" });
    expect(fin.shape({ annual: [] }, { period: "annual" }).note).toBe("no statements");
    expect(fin.shape(quarterlyOnly, { period: "quarterly" }).rows).toHaveLength(1);
  });
});
