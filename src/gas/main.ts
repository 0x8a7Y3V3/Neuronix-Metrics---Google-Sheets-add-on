// Entry points for Apps Script. Every exported function becomes a top-level
// function in the built Code.js (see scripts/build.mjs). Functions named
// sidebar* are called from the sidebar with google.script.run.
import {
  DATASETS,
  assembleTable,
  getDataset,
  importChunk,
  parseTickers,
  planImport,
  redact,
  runSync,
  testConnection,
  type ChunkResult,
  type ConnectionCheck,
  type DatasetId,
  type ParsedTickers,
  type Plan,
  type TickerStatus,
  type TickerStatusCode,
} from "../core";
import { handleEffect } from "./host";
import { forgetRecord, loadRecord, loadRecords, locationOf, placeNew, placeRefresh, type PlaceResult } from "./sheet";
import { UserError, clearApiKey, getApiKey, normalizeKey, requireRuntime, runtimeFor, setApiKey } from "./settings";

function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof UserError) throw new Error(err.message);
    let key = "";
    try {
      key = getApiKey() ?? "";
    } catch {
      // no access to user storage in this context
    }
    const message = redact(err instanceof Error ? err.message : String(err), key);
    console.error(message);
    throw new Error(`Something went wrong: ${message}`);
  }
}

function datasetId(input: unknown): DatasetId {
  return getDataset(String(input)).id;
}

function cleanTickers(input: unknown): string[] {
  const list = Array.isArray(input) ? input.map(String) : [];
  return parseTickers(list, requireRuntime().limits.maxTickers).tickers;
}

const STATUS_CODES: TickerStatusCode[] = ["ok", "cached", "not-found", "error", "not-fetched"];

/** Re-checks statuses sent back by the sidebar before they shape a table. */
function cleanStatuses(input: unknown, tickers: string[]): TickerStatus[] {
  const allowed = new Set(tickers);
  const list = Array.isArray(input) ? input : [];
  const out: TickerStatus[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const ticker = String(s.ticker);
    const status = String(s.status) as TickerStatusCode;
    if (!allowed.has(ticker) || !STATUS_CODES.includes(status)) continue;
    out.push({ ticker, status, ...(typeof s.message === "string" ? { message: s.message.slice(0, 200) } : {}) });
  }
  return out;
}

// ----- menu and sidebar -----

export function onOpen(): void {
  SpreadsheetApp.getUi()
    .createMenu("Neuronix Metrics")
    .addItem("Import data", "showImport")
    .addItem("Tables and refresh", "showTables")
    .addItem("Settings", "showSettings")
    .addToUi();
}

export function onInstall(): void {
  onOpen();
}

function openSidebar(tab: "import" | "tables" | "settings"): void {
  const template = HtmlService.createTemplateFromFile("Sidebar");
  template.tab = tab;
  SpreadsheetApp.getUi().showSidebar(template.evaluate().setTitle("Neuronix Metrics"));
}

export function showImport(): void {
  openSidebar("import");
}

export function showTables(): void {
  openSidebar("tables");
}

export function showSettings(): void {
  openSidebar("settings");
}

// ----- calls from the sidebar -----

export interface TableSummary {
  id: string;
  dataset: DatasetId;
  label: string;
  tickers: string[];
  location: string | null;
  updatedAt: string;
}

function summaries(): TableSummary[] {
  return loadRecords().map((r) => ({
    id: r.id,
    dataset: r.dataset,
    label: getDataset(r.dataset).label,
    tickers: r.tickers,
    location: locationOf(r),
    updatedAt: new Date(r.updatedAt).toISOString(),
  }));
}

export function sidebarGetState(): {
  connected: boolean;
  datasets: Array<{ id: string; label: string; units: number | null }>;
  maxTickers: number;
  tables: TableSummary[];
} {
  return guard(() => ({
    connected: getApiKey() !== null,
    datasets: DATASETS.map((d) => ({ id: d.id, label: d.label, units: d.unitsPerTicker })),
    maxTickers: runtimeFor("").limits.maxTickers,
    tables: summaries(),
  }));
}

export function sidebarConnect(input: unknown): ConnectionCheck {
  return guard(() => {
    const key = normalizeKey(input);
    const check = runSync(testConnection(runtimeFor(key)), handleEffect);
    if (check.ok) setApiKey(key);
    return check;
  });
}

export function sidebarDisconnect(): void {
  guard(() => clearApiKey());
}

export function sidebarParse(text: unknown): ParsedTickers {
  return guard(() => parseTickers(String(text ?? ""), runtimeFor("").limits.maxTickers));
}

export function sidebarReadSelection(): ParsedTickers {
  return guard(() => {
    const range = SpreadsheetApp.getActiveRange();
    if (!range) throw new UserError("Select the cells with tickers first.");
    if (range.getNumRows() * range.getNumColumns() > 5000) throw new UserError("Select at most 5,000 cells.");
    const cells = range.getDisplayValues().flat();
    return parseTickers(cells, runtimeFor("").limits.maxTickers);
  });
}

export function sidebarPlan(dataset: unknown, tickers: unknown, fresh: unknown): Plan {
  return guard(() =>
    runSync(
      planImport(requireRuntime(), { dataset: datasetId(dataset), tickers: cleanTickers(tickers), fresh: fresh === true }),
      handleEffect,
    ),
  );
}

export function sidebarImportChunk(dataset: unknown, tickers: unknown, offset: unknown, fresh: unknown): ChunkResult {
  return guard(() => {
    const req = { dataset: datasetId(dataset), tickers: cleanTickers(tickers), fresh: fresh === true };
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    return runSync(importChunk(requireRuntime(), req, start), handleEffect);
  });
}

export function sidebarWriteNew(
  dataset: unknown,
  tickers: unknown,
  statuses: unknown,
  destination: unknown,
  confirm: unknown,
): PlaceResult {
  return guard(() => {
    const req = { dataset: datasetId(dataset), tickers: cleanTickers(tickers) };
    const table = runSync(assembleTable(requireRuntime(), req, cleanStatuses(statuses, req.tickers)), handleEffect);
    const where = destination === "active-cell" ? "active-cell" : "new-sheet";
    return placeNew(table, req.dataset, getDataset(req.dataset).label, req.tickers, where, confirm === true);
  });
}

export function sidebarWriteRefresh(id: unknown, statuses: unknown, confirm: unknown): PlaceResult {
  return guard(() => {
    const record = loadRecord(String(id));
    const req = { dataset: record.dataset, tickers: record.tickers };
    const table = runSync(assembleTable(requireRuntime(), req, cleanStatuses(statuses, req.tickers)), handleEffect);
    return placeRefresh(record, table, confirm === true);
  });
}

export function sidebarListTables(): TableSummary[] {
  return guard(() => summaries());
}

export function sidebarForgetTable(id: unknown): void {
  guard(() => forgetRecord(String(id)));
}
