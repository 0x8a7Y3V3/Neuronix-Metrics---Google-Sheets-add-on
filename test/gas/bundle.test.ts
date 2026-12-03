// Builds Code.js with the example config and runs it against fake Apps Script
// services, to catch problems that only show up in the bundled script.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeGas } from "../helpers/fakeGas";

// Made-up answers for made-up tickers.
const data: Record<string, unknown> = {
  AAA: { pe: 11, note: "=HYPERLINK(1)" },
  BBB: { pe: 22, extra: { margin: 0.3 } },
};

function respond(url: string) {
  const t = url.split("/companies/")[1]?.split("/")[0] ?? "";
  if (url.endsWith("/companies/AAPL/")) return { status: 200, body: {} };
  return t in data ? { status: 200, body: data[t] } : { status: 404, body: { detail: "unknown" } };
}

let code = "";
beforeAll(() => {
  execFileSync("node", ["scripts/build.mjs", "--example"], { stdio: "pipe" });
  code = readFileSync("dist/Code.js", "utf8");
}, 60_000);

function load(respondWith = respond) {
  const gas = fakeGas(respondWith);
  const ctx = vm.createContext({ ...gas.globals });
  vm.runInContext(code, ctx);
  const fn = (name: string, ...args: unknown[]) => (ctx[name] as (...a: unknown[]) => unknown)(...args);
  return { gas, fn, ctx };
}

describe("built Code.js", () => {
  it("defines every entry point as a top-level function", () => {
    const { ctx } = load();
    for (const name of ["onOpen", "onInstall", "showImport", "sidebarGetState", "sidebarImportChunk", "sidebarWriteNew"]) {
      expect(typeof ctx[name]).toBe("function");
    }
  });

  it("adds the menu and opens the sidebar on the right tab", () => {
    const { gas, fn } = load();
    fn("onOpen");
    expect(gas.menus).toEqual(["Import data", "Tables and refresh", "Holdings (coming soon)", "Settings"]);
    fn("showSettings");
    expect(gas.sidebarTab()).toBe("settings");
  });

  it("refuses to work without a key and stores a key only after it is accepted", () => {
    const { gas, fn } = load();
    expect(() => fn("sidebarPlan", "ratios", ["AAA"], {}, false)).toThrow("Connect your Neuronix API key");
    expect(() => fn("sidebarConnect", "short")).toThrow("does not look like an API key");

    const check = fn("sidebarConnect", "  k_example_123  ") as { ok: boolean };
    expect(check.ok).toBe(true);
    expect(gas.userProps.getProperty("neuronix.apiKey")).toBe("k_example_123");
    const call = gas.fetches[0];
    expect(call?.url).toBe("https://api.example.com/api/v1/companies/AAPL/");
    expect(call?.params.headers.Authorization).toBe("Bearer k_example_123");
    expect(call?.params.followRedirects).toBe(false);
    expect((fn("sidebarGetState") as { connected: boolean }).connected).toBe(true);
  });

  it("does not store a rejected key", () => {
    const { gas, fn } = load(() => ({ status: 401, body: { detail: "nope" } }));
    expect((fn("sidebarConnect", "k_example_123") as { ok: boolean }).ok).toBe(false);
    expect(gas.userProps.getProperty("neuronix.apiKey")).toBeNull();
  });

  it("imports, writes a safe table on a new sheet and refreshes it", () => {
    const { gas, fn } = load();
    fn("sidebarConnect", "k_example_123");
    const tickers = ["AAA", "BBB", "ZZZ"];
    const plan = fn("sidebarPlan", "ratios", tickers, {}, false) as { units: number };
    expect(plan.units).toBe(6);

    const chunk = fn("sidebarImportChunk", "ratios", tickers, {}, 0, false) as { statuses: unknown[]; done: boolean };
    expect(chunk.done).toBe(true);
    const out = fn("sidebarWriteNew", "ratios", tickers, {}, chunk.statuses, "new-sheet", false) as { location: string };
    expect(out.location).toBe("Neuronix Ratios!A1:E5");

    const sheet = gas.sheets[1]!;
    expect(sheet.value(1, 1)).toMatch(/^Neuronix Metrics · Ratios · fetched /);
    expect([1, 2, 3, 4, 5, 6].map((c) => sheet.value(2, c))).toEqual(["ticker", "status", "pe", "note", "extra.margin", undefined]);
    expect(sheet.value(3, 4)).toBe("'=HYPERLINK(1)");
    expect(sheet.value(5, 2)).toBe("not found: unknown");
    expect(sheet.frozen).toBe(2);

    const tables = fn("sidebarListTables") as Array<{ id: string; location: string }>;
    expect(tables).toHaveLength(1);
    expect(tables[0]?.location).toBe("Neuronix Ratios!A1:E5");

    const sent = gas.fetches.length;
    const fresh = fn("sidebarImportChunk", "ratios", tickers, {}, 0, true) as { statuses: unknown[] };
    expect(gas.fetches.length).toBe(sent + 3);
    const again = fn("sidebarWriteRefresh", tables[0]!.id, fresh.statuses, false) as { location: string };
    expect(again.location).toBe("Neuronix Ratios!A1:E5");
    expect(JSON.stringify([...gas.docProps.data.values()])).not.toContain("k_example_123");
  });

  it("asks before overwriting cells at the selected cell", () => {
    const { gas, fn } = load();
    fn("sidebarConnect", "k_example_123");
    const sheet = gas.sheets[0]!;
    sheet.getRange(2, 1).setValues([["keep me"]]);
    const chunk = fn("sidebarImportChunk", "ratios", ["AAA"], {}, 0, false) as { statuses: unknown[] };
    const first = fn("sidebarWriteNew", "ratios", ["AAA"], {}, chunk.statuses, "active-cell", false) as { needsConfirm?: string };
    expect(first.needsConfirm).toContain("already has content");
    expect(sheet.value(2, 1)).toBe("keep me");
    const second = fn("sidebarWriteNew", "ratios", ["AAA"], {}, chunk.statuses, "active-cell", true) as { location: string };
    expect(second.location).toBe("Sheet1!A1:D3");
  });

  it("imports price history with its date options and refreshes with the same options", () => {
    const { gas, fn } = load((url) =>
      url.includes("/market/history/")
        ? { status: 200, body: { schema_version: 1, data: { observations: [{ date: "2024-01-02", close: 5 }, { date: "2024-01-03", close: 6 }] }, meta: {} } }
        : { status: 200, body: {} },
    );
    fn("sidebarConnect", "k_example_123");
    const opts = { start: "2024-01-02", end: "2024-01-02" };
    expect(() => fn("sidebarPlan", "history", ["AAA"], opts, false)).toThrow("before the end");
    const options = { start: "2024-01-01", end: "2024-01-02" };
    const chunk = fn("sidebarImportChunk", "history", ["AAA"], options, 0, false) as { statuses: unknown[] };
    expect(gas.fetches.at(-1)?.url).toBe("https://api.example.com/api/v1/market/history/?ticker=AAA&start=2024-01-01&end=2024-01-03");
    const out = fn("sidebarWriteNew", "history", ["AAA"], options, chunk.statuses, "new-sheet", false) as { location: string };
    expect(out.location).toBe("Neuronix Price history!A1:D3");
    const sheet = gas.sheets[1]!;
    expect(sheet.value(1, 1)).toMatch(/^Neuronix Metrics · Price history \(from 2024-01-01, to 2024-01-02\) · fetched /);
    expect([sheet.value(3, 3), sheet.value(3, 4)]).toEqual(["2024-01-02", 5]);
    expect(sheet.value(4, 1)).toBeUndefined(); // 2024-01-03 is after the end day

    const [table] = fn("sidebarListTables") as Array<{ id: string; options: Record<string, string> }>;
    expect(table?.options).toEqual(options);
    const fresh = fn("sidebarImportChunk", "history", ["AAA"], table!.options, 0, true) as { statuses: unknown[] };
    expect((fn("sidebarWriteRefresh", table!.id, fresh.statuses, false) as { location: string }).location).toBe(
      "Neuronix Price history!A1:D3",
    );
  });

  it("serves cell formulas only with a key and only once they are turned on", () => {
    const { gas, fn } = load((url) =>
      url.includes("/market/quote/")
        ? { status: 200, body: { schema_version: 1, data: { ticker: "AAA", price: 12.5, currency: "USD" }, meta: {} } }
        : url.includes("/ratios/")
          ? { status: 200, body: { schema_version: 1, data: { ratios: [{ key: "pe_ratio", value: 9 }] }, meta: {} } }
          : { status: 200, body: {} },
    );
    expect(() => fn("NEURONIX", "AAA", "pe_ratio")).toThrow("connect an API key");
    fn("sidebarConnect", "k_example_123");
    expect(() => fn("NEURONIX", "AAA", "pe_ratio")).toThrow("turn on cell formulas");
    expect(fn("sidebarSetFormulas", true)).toBe(true);

    expect(fn("NEURONIX", "AAA", "pe_ratio")).toBe(9);
    expect(fn("NEURONIX", "aaa", "PRICE")).toBe(12.5);
    expect(fn("NEURONIX", [["AAA"], [""], ["BBB"]], "pe_ratio")).toEqual([[9], [""], [9]]);
    expect(() => fn("NEURONIX", "AAA", "nope")).toThrow('has no field "nope". Try: pe_ratio');
    expect(() => fn("NEURONIX", "AAA", "date", "history")).toThrow("use NEURONIX_TABLE");

    const sent = gas.fetches.length;
    fn("NEURONIX", "AAA", "pe_ratio");
    expect(gas.fetches.length).toBe(sent); // cached
    expect(gas.fetches.every((f) => !f.url.includes("k_example_123"))).toBe(true);
  });

  it("returns whole tables from NEURONIX_HISTORY, taking dates from cells", () => {
    const { gas, fn } = load(() => ({
      status: 200,
      body: { schema_version: 1, data: { observations: [{ date: "2024-03-01", close: 1 }] }, meta: {} },
    }));
    fn("sidebarConnect", "k_example_123");
    fn("sidebarSetFormulas", true);
    const t = fn("NEURONIX_HISTORY", "AAA", new Date(Date.UTC(2024, 2, 1)), "2024-03-05");
    expect(t).toEqual([["date", "close"], ["2024-03-01", 1]]);
    expect(gas.fetches.at(-1)?.url).toContain("/market/history/?ticker=AAA&start=2024-03-01&end=2024-03-06");
    expect(() => fn("NEURONIX_TABLE", "AAA", "sentiment", "999")).toThrow("from 1 to 365");
  });

  it("previews holdings from the selection and keeps analysis switched off", () => {
    const { gas, fn } = load();
    const sheet = gas.sheets[0]!;
    sheet.getRange(1, 1, 3, 2).setValues([["Ticker", "Weight"], ["AAA", 60], ["BBB", 40]]);
    sheet.active = { row: 1, col: 1, rows: 3, cols: 2 };
    const p = fn("sidebarPreviewHoldings") as { summary: string; holdings: unknown[]; canAnalyze: boolean };
    expect(p.summary).toBe("2 holdings, 2 tickers.");
    expect(p.holdings).toEqual([{ ticker: "AAA", weight: 0.6 }, { ticker: "BBB", weight: 0.4 }]);
    expect(p.canAnalyze).toBe(false);
    expect(() => fn("sidebarAnalyzeHoldings")).toThrow("coming soon");
    expect(gas.fetches).toHaveLength(0);
  });

  it("never sends a request again when a batch gets no answer", () => {
    const { gas, fn } = load((url) =>
      url.endsWith("/companies/AAPL/") ? { status: 200, body: {} } : url.includes("/SLOW/") ? { status: -1, body: {} } : { status: 200, body: { pe: 1 } },
    );
    fn("sidebarConnect", "k_example_123");
    const before = gas.fetches.length;
    const chunk = fn("sidebarImportChunk", "ratios", ["AAA", "SLOW"], {}, 0, false) as { statuses: Array<{ status: string; message?: string }> };
    expect(gas.fetches.length - before).toBe(2);
    expect(chunk.statuses.map((s) => s.status)).toEqual(["error", "error"]);
    expect(chunk.statuses[0]?.message).toContain("not sent again");
  });

  it("reports unexpected errors without the key", () => {
    const { fn } = load(() => ({ status: 200, body: {} }));
    fn("sidebarConnect", "k_example_123");
    let message = "";
    try {
      fn("sidebarImportChunk", "no-such-dataset", ["AAA"], {}, 0, false);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toBe("Something went wrong: Unknown dataset: no-such-dataset");
  });
});
