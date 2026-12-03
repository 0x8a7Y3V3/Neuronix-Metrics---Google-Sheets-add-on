import { describe, expect, it } from "vitest";
import {
  FormulaError,
  cacheKey,
  defaultDatasetFor,
  fetchForFormula,
  formulaCell,
  getDataset,
  pickField,
  runSync,
} from "../../src/core";
import { FakeHost, json, runtime, tickerOf } from "../helpers/fakeHost";

describe("formula helpers", () => {
  it("pick a field by name, ignoring case, or by its last part", () => {
    const t = { columns: ["pe_ratio", "company.current.score"], rows: [{ pe_ratio: 9, "company.current.score": 0.5 }] };
    expect(pickField(t, "pe_ratio")).toEqual({ found: true, value: 9 });
    expect(pickField(t, "PE_Ratio")).toEqual({ found: true, value: 9 });
    expect(pickField(t, "score")).toEqual({ found: true, value: 0.5 });
    expect(pickField(t, "nope")).toEqual({ found: false, suggestions: ["pe_ratio", "company.current.score"] });
  });

  it("choose quote for price fields and ratios otherwise", () => {
    expect(defaultDatasetFor("Price").id).toBe("quote");
    expect(defaultDatasetFor("pe_ratio").id).toBe("ratios");
  });

  it("strip control characters from text", () => {
    expect(formulaCell("a\u0007b")).toBe("ab");
    expect(formulaCell(3)).toBe(3);
  });
});

describe("fetchForFormula", () => {
  const ds = getDataset("ratios");

  it("uses the cache, fetches the rest and reports each ticker", () => {
    const host = new FakeHost((r) => (tickerOf(r) === "AAA" ? json(200, { pe: 1 }) : json(404, {})));
    host.cache.set(cacheKey("ratios", "BBB"), 'v:{"pe":2}');
    const out = runSync(fetchForFormula(runtime(), ds, ["AAA", "BBB", "ZZZ"], {}), host.handle);
    expect(out).toEqual([
      { ticker: "AAA", ok: true, data: { pe: 1 } },
      { ticker: "BBB", ok: true, data: { pe: 2 } },
      { ticker: "ZZZ", ok: false, message: "not found" },
    ]);
    expect(host.sent).toHaveLength(2);
    expect(host.cache.get(cacheKey("ratios", "AAA"))).toBe('v:{"pe":1}');
  });

  it("throws for a rejected key or used-up units", () => {
    const host = new FakeHost(() => json(429, { error: { code: "API_QUOTA_EXHAUSTED", message: "No units left.", retryable: false } }));
    expect(() => runSync(fetchForFormula(runtime(), ds, ["AAA"], {}), host.handle)).toThrow(FormulaError);
  });
});
