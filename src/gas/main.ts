// Entry points for Apps Script. Every exported function becomes a top-level
// function in the built Code.js (see scripts/build.mjs). Functions named
// sidebar* are called from the sidebar with google.script.run.
import {
  DATASETS,
  assembleTable,
  describeOptions,
  getDataset,
  importChunk,
  initialValue,
  normalizeOptions,
  parseTickers,
  planImport,
  redact,
  runSync,
  testConnection,
  type ChunkResult,
  type ConnectionCheck,
  type HoldingsAnalyzer,
  type HoldingsPayload,
  parseHoldings,
  summarizeHoldings,
  type DatasetId,
  type Options,
  type ParsedTickers,
  type Plan,
  type TickerStatus,
  type TickerStatusCode,
} from "../core";
import { neuronixHistory, neuronixTable, neuronixValue } from "./formulas";
import { handleEffect } from "./host";
import { forgetRecord, loadRecord, loadRecords, locationOf, placeNew, placeRefresh, type PlaceResult } from "./sheet";
import {
  UserError,
  clearApiKey,
  formulasEnabled,
  getApiKey,
  normalizeKey,
  requireRuntime,
  runtimeFor,
  setApiKey,
  setFormulasEnabled,
} from "./settings";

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

function cleanOptions(dataset: DatasetId, input: unknown): Options {
  try {
    return normalizeOptions(getDataset(dataset), input, Date.now());
  } catch (err) {
    throw new UserError(err instanceof Error ? err.message : String(err));
  }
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
    .addItem("Holdings (coming soon)", "showHoldings")
    .addItem("Settings", "showSettings")
    .addToUi();
}

export function onInstall(): void {
  onOpen();
}

function openSidebar(tab: "import" | "tables" | "holdings" | "settings"): void {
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

export function showHoldings(): void {
  openSidebar("holdings");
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
  options: Options;
  location: string | null;
  updatedAt: string;
}

function summaries(): TableSummary[] {
  return loadRecords()
    .filter((r) => DATASETS.some((d) => d.id === r.dataset))
    .map((r) => summary(r));
}

function summary(r: ReturnType<typeof loadRecords>[number]): TableSummary {
  const ds = getDataset(r.dataset);
  const described = describeOptions(ds, r.options ?? {});
  return {
    id: r.id,
    dataset: r.dataset,
    label: described ? `${ds.label} (${described})` : ds.label,
    tickers: r.tickers,
    options: r.options ?? {},
    location: locationOf(r),
    updatedAt: new Date(r.updatedAt).toISOString(),
  };
}

export interface DatasetInfo {
  id: string;
  label: string;
  group: string;
  units: number;
  layout: "wide" | "long";
  options: Array<{
    id: string;
    label: string;
    kind: string;
    required: boolean;
    min?: number;
    max?: number;
    choices?: Array<{ value: string; label: string }>;
    value: string;
    help?: string;
  }>;
}

export function sidebarGetState(): {
  connected: boolean;
  formulas: boolean;
  datasets: DatasetInfo[];
  maxTickers: number;
  tables: TableSummary[];
} {
  return guard(() => ({
    connected: getApiKey() !== null,
    formulas: formulasEnabled(),
    datasets: DATASETS.map((d) => ({
      id: d.id,
      label: d.label,
      group: d.group,
      units: d.unitsPerTicker,
      layout: d.layout,
      options: d.options.map((o) => ({
        id: o.id,
        label: o.label,
        kind: o.kind,
        required: o.required,
        ...(o.min !== undefined ? { min: o.min } : {}),
        ...(o.max !== undefined ? { max: o.max } : {}),
        ...(o.choices ? { choices: o.choices } : {}),
        ...(o.help ? { help: o.help } : {}),
        value: initialValue(o, Date.now()),
      })),
    })),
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

export function sidebarSetFormulas(on: unknown): boolean {
  return guard(() => {
    setFormulasEnabled(on === true);
    return formulasEnabled();
  });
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

function importRequest(dataset: unknown, tickers: unknown, options: unknown, fresh: unknown) {
  const id = datasetId(dataset);
  return { dataset: id, tickers: cleanTickers(tickers), options: cleanOptions(id, options), fresh: fresh === true };
}

export function sidebarPlan(dataset: unknown, tickers: unknown, options: unknown, fresh: unknown): Plan {
  return guard(() => runSync(planImport(requireRuntime(), importRequest(dataset, tickers, options, fresh)), handleEffect));
}

export function sidebarImportChunk(
  dataset: unknown,
  tickers: unknown,
  options: unknown,
  offset: unknown,
  fresh: unknown,
): ChunkResult {
  return guard(() => {
    const req = importRequest(dataset, tickers, options, fresh);
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    return runSync(importChunk(requireRuntime(), req, start), handleEffect);
  });
}

export function sidebarWriteNew(
  dataset: unknown,
  tickers: unknown,
  options: unknown,
  statuses: unknown,
  destination: unknown,
  confirm: unknown,
): PlaceResult {
  return guard(() => {
    const req = importRequest(dataset, tickers, options, false);
    const table = runSync(assembleTable(requireRuntime(), req, cleanStatuses(statuses, req.tickers)), handleEffect);
    const where = destination === "active-cell" ? "active-cell" : "new-sheet";
    const label = getDataset(req.dataset).label;
    return placeNew(table, req.dataset, label, req.tickers, req.options, where, confirm === true);
  });
}

export function sidebarWriteRefresh(id: unknown, statuses: unknown, confirm: unknown): PlaceResult {
  return guard(() => {
    const record = loadRecord(String(id));
    const req = { dataset: record.dataset, tickers: record.tickers, options: cleanOptions(record.dataset, record.options ?? {}) };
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

// ----- holdings (coming soon) -----

/**
 * The service that will analyse holdings. Neuronix has no such API yet, so
 * there is none; when there is, it plugs in here behind the holdingsAnalysis
 * build flag.
 */
const holdingsAnalyzer: HoldingsAnalyzer | null = null;

export interface HoldingsPreview {
  summary: string;
  total: number;
  holdings: HoldingsPayload["holdings"];
  warnings: HoldingsPayload["warnings"];
  canAnalyze: boolean;
}

function readHoldings(): HoldingsPayload {
  const range = SpreadsheetApp.getActiveRange();
  if (!range) throw new UserError("Select your holdings, with their header row, first.");
  if (range.getNumColumns() > 50) throw new UserError("Select at most 50 columns.");
  try {
    return parseHoldings(range.getValues() as Array<Array<string | number | boolean | null>>, Date.now(), "sheets");
  } catch (err) {
    throw new UserError(err instanceof Error ? err.message : String(err));
  }
}

export function sidebarPreviewHoldings(): HoldingsPreview {
  return guard(() => {
    const p = readHoldings();
    return {
      summary: summarizeHoldings(p),
      total: p.holdings.length,
      holdings: p.holdings.slice(0, 25),
      warnings: p.warnings.slice(0, 20),
      canAnalyze: __NEURONIX_CONFIG__.holdingsAnalysis && holdingsAnalyzer !== null,
    };
  });
}

export function sidebarAnalyzeHoldings(): unknown {
  return guard(() => {
    if (!__NEURONIX_CONFIG__.holdingsAnalysis || holdingsAnalyzer === null) {
      throw new UserError("Holdings analysis is coming soon to Neuronix Metrics. For now the add-on checks and previews your holdings.");
    }
    return (holdingsAnalyzer as HoldingsAnalyzer).analyze(readHoldings());
  });
}

// ----- cell formulas -----
// The JSDoc below is copied into Code.js, where Sheets reads it for the
// formula help. Keep @customfunction on each.

/**
 * Returns one Neuronix Metrics value per ticker, such as a ratio or the last price.
 * Uses the spreadsheet owner's API key and units; results are cached.
 *
 * @param {string|Array<Array<string>>} ticker A ticker such as "AAPL", or a range of tickers (at most 50).
 * @param {string} field The field, such as "pe_ratio" or "price". An error lists the fields there are.
 * @param {string} [dataset] quote, overview, ratios, valuation, valuation-v2, score or sentiment. Default: quote for price fields, otherwise ratios.
 * @return The value, or one value per ticker for a range.
 * @customfunction
 */
export function NEURONIX(ticker: unknown, field: unknown, dataset?: unknown): unknown {
  return neuronixValue(ticker, field, dataset);
}

/**
 * Returns a whole Neuronix Metrics table for one ticker, with a header row.
 * Uses the spreadsheet owner's API key and units; results are cached.
 *
 * @param {string} ticker A ticker such as "AAPL".
 * @param {string} dataset Any dataset, such as "financials", "news", "forecast" or "research".
 * @param {string} [option1] The dataset's first option, in the order the sidebar shows them (for example a start date, YYYY-MM-DD).
 * @param {string} [option2] The second option.
 * @param {string} [option3] The third option.
 * @param {string} [option4] The fourth option.
 * @return The table.
 * @customfunction
 */
export function NEURONIX_TABLE(
  ticker: unknown,
  dataset: unknown,
  option1?: unknown,
  option2?: unknown,
  option3?: unknown,
  option4?: unknown,
): unknown {
  return neuronixTable(ticker, dataset, option1, option2, option3, option4);
}

/**
 * Returns daily prices for one ticker, with a header row.
 * Uses the spreadsheet owner's API key and units; results are cached for an hour.
 *
 * @param {string} ticker A ticker such as "AAPL".
 * @param {string|Date} [start] First day, a date or YYYY-MM-DD. Default: a year ago.
 * @param {string|Date} [end] Last day. Default: today.
 * @return The price table.
 * @customfunction
 */
export function NEURONIX_HISTORY(ticker: unknown, start?: unknown, end?: unknown): unknown {
  return neuronixHistory(ticker, start, end);
}
