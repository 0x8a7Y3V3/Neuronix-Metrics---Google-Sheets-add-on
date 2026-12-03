import { describe, expect, it } from "vitest";
import { buildTable, cleanCell, flattenResponse, formatUtc, getDataset } from "../../src/core";

describe("flattenResponse", () => {
  it("turns a flat object into one row and nests with dots", () => {
    const r = flattenResponse({ pe: 21.5, margins: { gross: 0.4, net: 0.2 }, tags: ["a", "b"] });
    expect(r.columns).toEqual(["pe", "margins.gross", "margins.net", "tags"]);
    expect(r.rows).toEqual([{ pe: 21.5, "margins.gross": 0.4, "margins.net": 0.2, tags: "a, b" }]);
  });

  it("expands one array of objects and repeats plain context fields", () => {
    const r = flattenResponse({ currency: "USD", years: [{ year: 2024, revenue: 10 }, { year: 2025, revenue: 12 }] });
    expect(r.rows).toEqual([
      { currency: "USD", year: 2024, revenue: 10 },
      { currency: "USD", year: 2025, revenue: 12 },
    ]);
  });

  it("labels rows by section when there are several arrays", () => {
    const r = flattenResponse({ annual: [{ y: 1 }], quarterly: [{ q: 2 }] });
    expect(r.columns).toEqual(["section", "y", "q"]);
    expect(r.rows).toEqual([{ section: "annual", y: 1 }, { section: "quarterly", q: 2 }]);
  });

  it("unwraps a data envelope", () => {
    const r = flattenResponse({ ticker: "ZZZ", data: { score: 7 } });
    expect(r.rows).toEqual([{ ticker: "ZZZ", score: 7 }]);
  });

  it("handles arrays, scalars and odd values", () => {
    expect(flattenResponse([{ a: 1 }, { b: 2 }]).columns).toEqual(["a", "b"]);
    expect(flattenResponse([1, 2]).rows).toEqual([{ value: 1 }, { value: 2 }]);
    expect(flattenResponse(5).rows).toEqual([{ value: 5 }]);
    expect(flattenResponse({ x: Number.NaN }).rows).toEqual([{ x: null }]);
  });
});

describe("cleanCell", () => {
  it("neutralises text a spreadsheet would run as a formula", () => {
    expect(cleanCell("=IMPORTDATA(1)")).toBe("'=IMPORTDATA(1)");
    expect(cleanCell("@SUM(1)")).toBe("'@SUM(1)");
    expect(cleanCell("+cmd")).toBe("'+cmd");
    expect(cleanCell("-x")).toBe("'-x");
  });

  it("leaves numbers, signed numeric text and plain text alone", () => {
    expect(cleanCell(-3)).toBe(-3);
    expect(cleanCell("-3.5")).toBe("-3.5");
    expect(cleanCell("Apple")).toBe("Apple");
    expect(cleanCell(null)).toBeNull();
  });

  it("strips control characters and cuts long text", () => {
    expect(cleanCell("a\u0000b")).toBe("ab");
    expect((cleanCell("x".repeat(3000)) as string).length).toBe(2001);
  });
});

describe("buildTable", () => {
  const t = Date.UTC(2026, 0, 2, 3, 4);

  it("joins columns across tickers and keeps one row per ticker on failure", () => {
    const table = buildTable(
      getDataset("ratios"),
      [
        { status: { ticker: "AAA", status: "ok" }, data: { pe: 10, ticker: "AAA" } },
        { status: { ticker: "BBB", status: "cached" }, data: { pb: 2 } },
        { status: { ticker: "CCC", status: "not-found" } },
        { status: { ticker: "DDD", status: "error", message: "boom" } },
      ],
      t,
    );
    expect(table.caption).toBe("Neuronix Metrics · Ratios · fetched 2026-01-02 03:04 UTC");
    expect(table.header).toEqual(["ticker", "status", "pe", "data.ticker", "pb"]);
    expect(table.rows).toEqual([
      ["AAA", "ok", 10, "AAA", null],
      ["BBB", "ok (cached)", null, null, 2],
      ["CCC", "not found", null, null, null],
      ["DDD", "error: boom", null, null, null],
    ]);
  });

  it("cleans every data cell", () => {
    const table = buildTable(getDataset("score"), [{ status: { ticker: "X", status: "ok" }, data: { note: "=1+1" } }], t);
    expect(table.rows[0]).toEqual(["X", "ok", "'=1+1"]);
  });

  it("formats times in UTC", () => {
    expect(formatUtc(Date.UTC(2026, 11, 3, 16, 5))).toBe("2026-12-03 16:05 UTC");
  });
});

describe("buildTable notes", () => {
  it("shows why a ticker has no rows", () => {
    const t = buildTable(getDataset("financials"), [{ status: { ticker: "AAA", status: "ok" }, data: { annual: [], quarterly: [{ statement: "x", metrics: [{ key: "r", observations: [{ period_end: "2025-03-31", value: 1 }] }] }] } }], 0, { period: "annual" });
    expect(t.rows).toEqual([["AAA", "ok (no annual statements; try Quarterly)"]]);
  });
});
