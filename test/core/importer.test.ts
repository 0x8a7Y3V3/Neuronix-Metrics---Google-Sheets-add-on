import { describe, expect, it } from "vitest";
import {
  assembleTable,
  cacheKey,
  importChunk,
  planImport,
  runSync,
  testConnection,
  type ImportRequest,
  type TickerStatus,
} from "../../src/core";
import { FakeHost, json, runtime, tickerOf } from "../helpers/fakeHost";

// Made-up figures for made-up tickers.
const sample: Record<string, unknown> = {
  AAA: { pe: 12.5, margin: 0.31 },
  BBB: { pe: 8.1, margin: 0.12 },
  CCC: { pe: 30.2, margin: 0.05 },
};

const api = (r: { url: string }) => {
  const t = tickerOf(r as never);
  return t in sample ? json(200, sample[t]) : json(404, { detail: "unknown ticker" });
};

const req: ImportRequest = { dataset: "ratios", tickers: ["AAA", "BBB", "ZZZ", "CCC"] };

describe("planImport", () => {
  it("counts cached tickers and estimates units", () => {
    const host = new FakeHost();
    host.cache.set(cacheKey("ratios", "AAA"), 'v:{"pe":1}');
    const plan = runSync(planImport(runtime({ chunkSize: 3 }), req), host.handle);
    expect(plan).toMatchObject({ tickers: 4, cached: 1, toFetch: 3, units: 6, chunks: 2, warnings: [] });
  });

  it("prices every dataset", () => {
    const plan = runSync(planImport(runtime(), { dataset: "valuation", tickers: ["AAA", "BBB"] }), new FakeHost().handle);
    expect(plan.units).toBe(6);
    expect(plan.warnings).toEqual([]);
  });

  it("keeps results for different request options apart in the cache", () => {
    const host = new FakeHost();
    host.cache.set(cacheKey("history", "AAA", "2024-01-01:2024-12-31"), 'v:{"x":1}');
    const same = { dataset: "history" as const, tickers: ["AAA"], options: { start: "2024-01-01", end: "2024-12-31" } };
    expect(runSync(planImport(runtime(), same), host.handle).cached).toBe(1);
    const other = { ...same, options: { start: "2023-01-01", end: "2024-12-31" } };
    expect(runSync(planImport(runtime(), other), host.handle).cached).toBe(0);
  });

  it("rejects empty and oversized imports", () => {
    expect(() => runSync(planImport(runtime(), { dataset: "ratios", tickers: [] }), new FakeHost().handle)).toThrow(
      "at least one",
    );
    expect(() =>
      runSync(planImport(runtime({ maxTickers: 1 }), { dataset: "ratios", tickers: ["A", "B"] }), new FakeHost().handle),
    ).toThrow("at most 1");
  });
});

describe("importChunk and assembleTable", () => {
  it("imports in chunks, caches results and builds the table without refetching", () => {
    const host = new FakeHost(api);
    const rt = runtime({ chunkSize: 3 });
    const first = runSync(importChunk(rt, req, 0), host.handle);
    expect(first).toMatchObject({ next: 3, done: false, unitsUsed: 4 });
    expect(first.statuses.map((s) => s.status)).toEqual(["ok", "ok", "not-found"]);

    const second = runSync(importChunk(rt, req, 3), host.handle);
    expect(second).toMatchObject({ next: 4, done: true, unitsUsed: 2 });

    const sentBefore = host.sent.length;
    const statuses: TickerStatus[] = [...first.statuses, ...second.statuses];
    const table = runSync(assembleTable(rt, req, statuses), host.handle);
    expect(host.sent.length).toBe(sentBefore);
    expect(table.header).toEqual(["ticker", "status", "pe", "margin"]);
    expect(table.rows).toEqual([
      ["AAA", "ok", 12.5, 0.31],
      ["BBB", "ok", 8.1, 0.12],
      ["ZZZ", "not found: unknown ticker", null, null],
      ["CCC", "ok", 30.2, 0.05],
    ]);
  });

  it("uses the cache on a second run and spends no units", () => {
    const host = new FakeHost(api);
    runSync(importChunk(runtime(), req, 0), host.handle);
    const sent = host.sent.length;
    const again = runSync(importChunk(runtime(), req, 0), host.handle);
    expect(host.sent.length).toBe(sent + 1); // only the unknown ticker is asked again
    expect(again.statuses.map((s) => s.status)).toEqual(["cached", "cached", "not-found", "cached"]);
    expect(again.unitsUsed).toBe(0);
  });

  it("fetches everything again for a refresh", () => {
    const host = new FakeHost(api);
    runSync(importChunk(runtime(), req, 0), host.handle);
    const sent = host.sent.length;
    const plan = runSync(planImport(runtime(), { ...req, fresh: true }), host.handle);
    expect(plan).toMatchObject({ cached: 0, toFetch: 4 });
    const again = runSync(importChunk(runtime(), { ...req, fresh: true }, 0), host.handle);
    expect(host.sent.length).toBe(sent + 4);
    expect(again.statuses.map((s) => s.status)).toEqual(["ok", "ok", "not-found", "ok"]);
  });

  it("stops at a rejected key and says why", () => {
    const host = new FakeHost(() => json(401, { detail: "The key k_test1 is revoked." }));
    const out = runSync(importChunk(runtime(), req, 0), host.handle);
    expect(out.done).toBe(true);
    expect(out.fatal).toEqual({ code: "unauthorized", message: "The key [key] is revoked." });
    expect(JSON.stringify(out)).not.toContain("k_test1");
  });

  it("fetches again what the cache dropped before assembling", () => {
    const host = new FakeHost(api);
    const statuses: TickerStatus[] = [{ ticker: "AAA", status: "ok" }];
    const table = runSync(assembleTable(runtime(), { dataset: "ratios", tickers: ["AAA"] }, statuses), host.handle);
    expect(host.sent).toHaveLength(1);
    expect(table.rows[0]).toEqual(["AAA", "ok", 12.5, 0.31]);
  });
});

describe("testConnection", () => {
  it.each([
    [200, true],
    [404, true],
    [402, true],
    [429, true],
    [401, false],
    [503, false],
  ])("status %i gives ok=%s", (status, ok) => {
    const host = new FakeHost(() => json(status, {}));
    expect(runSync(testConnection(runtime()), host.handle).ok).toBe(ok);
  });
});

describe("units left", () => {
  it("passes the API's units-left figure through a chunk and the connection check", () => {
    const host = new FakeHost((r) => ({ ...api(r), headers: { "X-Neuronix-Quota-Remaining": "4321" } }));
    const out = runSync(importChunk(runtime(), { dataset: "ratios", tickers: ["AAA"] }, 0), host.handle);
    expect(out.quota).toEqual({ remaining: 4321 });
    const check = runSync(testConnection(runtime()), new FakeHost(() => json(200, {}, { "X-Neuronix-Quota-Remaining": "4321" })).handle);
    expect(check.message).toBe("Connected. The key was accepted. 4,321 units left this month.");
  });
});
