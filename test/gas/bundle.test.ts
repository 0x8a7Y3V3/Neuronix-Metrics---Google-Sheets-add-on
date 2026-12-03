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
  if (url.endsWith("/companies/AAPL")) return { status: 200, body: {} };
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
    expect(gas.menus).toEqual(["Import data", "Tables and refresh", "Settings"]);
    fn("showSettings");
    expect(gas.sidebarTab()).toBe("settings");
  });

  it("refuses to work without a key and stores a key only after it is accepted", () => {
    const { gas, fn } = load();
    expect(() => fn("sidebarPlan", "ratios", ["AAA"], false)).toThrow("Connect your Neuronix API key");
    expect(() => fn("sidebarConnect", "short")).toThrow("does not look like an API key");

    const check = fn("sidebarConnect", "  k_example_123  ") as { ok: boolean };
    expect(check.ok).toBe(true);
    expect(gas.userProps.getProperty("neuronix.apiKey")).toBe("k_example_123");
    const call = gas.fetches[0];
    expect(call?.url).toBe("https://api.example.com/api/v1/companies/AAPL");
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
    const plan = fn("sidebarPlan", "ratios", tickers, false) as { units: number };
    expect(plan.units).toBe(6);

    const chunk = fn("sidebarImportChunk", "ratios", tickers, 0, false) as { statuses: unknown[]; done: boolean };
    expect(chunk.done).toBe(true);
    const out = fn("sidebarWriteNew", "ratios", tickers, chunk.statuses, "new-sheet", false) as { location: string };
    expect(out.location).toBe("Neuronix Ratios!A1:E5");

    const sheet = gas.sheets[1]!;
    expect(sheet.value(1, 1)).toMatch(/^Neuronix Metrics · Ratios · fetched /);
    expect([1, 2, 3, 4, 5, 6].map((c) => sheet.value(2, c))).toEqual(["ticker", "status", "pe", "note", "extra.margin", undefined]);
    expect(sheet.value(3, 4)).toBe("'=HYPERLINK(1)");
    expect(sheet.value(5, 2)).toBe("not found");
    expect(sheet.frozen).toBe(2);

    const tables = fn("sidebarListTables") as Array<{ id: string; location: string }>;
    expect(tables).toHaveLength(1);
    expect(tables[0]?.location).toBe("Neuronix Ratios!A1:E5");

    const sent = gas.fetches.length;
    const fresh = fn("sidebarImportChunk", "ratios", tickers, 0, true) as { statuses: unknown[] };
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
    const chunk = fn("sidebarImportChunk", "ratios", ["AAA"], 0, false) as { statuses: unknown[] };
    const first = fn("sidebarWriteNew", "ratios", ["AAA"], chunk.statuses, "active-cell", false) as { needsConfirm?: string };
    expect(first.needsConfirm).toContain("already has content");
    expect(sheet.value(2, 1)).toBe("keep me");
    const second = fn("sidebarWriteNew", "ratios", ["AAA"], chunk.statuses, "active-cell", true) as { location: string };
    expect(second.location).toBe("Sheet1!A1:D3");
  });

  it("reports unexpected errors without the key", () => {
    const { fn } = load(() => ({ status: 200, body: {} }));
    fn("sidebarConnect", "k_example_123");
    let message = "";
    try {
      fn("sidebarImportChunk", "no-such-dataset", ["AAA"], 0, false);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toBe("Something went wrong: Unknown dataset: no-such-dataset");
  });
});
