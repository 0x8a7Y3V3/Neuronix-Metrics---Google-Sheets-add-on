// Cell formulas such as =NEURONIX("AAPL", "pe_ratio"). Google runs these as
// custom functions: they must finish within 30 seconds, cannot ask for
// permissions, and read the spreadsheet owner's stored key, whoever's edit
// made them recalculate. So they work only after the owner turns them on in
// Settings, and they share the sidebar's cache, pacing and redaction.
import {
  DEFAULT_LIMITS,
  FORMULA_LIMITS,
  FORMULA_MAX_TICKERS,
  FormulaError,
  defaultDatasetFor,
  fetchForFormula,
  formulaCell,
  getDataset,
  normalizeOptions,
  parseTickers,
  pickField,
  redact,
  runSync,
  type Cell,
  type DatasetDef,
  type Options,
  type Runtime,
} from "../core";
import { handleEffect } from "./host";
import { formulasEnabled, getApiKey, runtimeFor } from "./settings";

type In = unknown;
type Out = Cell | Cell[][];

function fail(message: string): never {
  throw new Error(message);
}

function formulaRuntime(): Runtime {
  const key = getApiKey();
  if (!key) fail("Neuronix: connect an API key in Extensions > Neuronix Metrics > Settings.");
  if (!formulasEnabled()) fail("Neuronix: turn on cell formulas in Neuronix Metrics > Settings.");
  const rt = runtimeFor(key);
  return { ...rt, limits: { ...DEFAULT_LIMITS, ...FORMULA_LIMITS } };
}

function run<T>(rt: Runtime, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    const message = redact(err instanceof Error ? err.message : String(err), rt.key);
    fail(err instanceof FormulaError ? `Neuronix: ${message}` : `Neuronix: ${message.slice(0, 200)}`);
  }
}

function toText(v: unknown): string {
  if (Object.prototype.toString.call(v) === "[object Date]") {
    const tz = SpreadsheetApp.getActive()?.getSpreadsheetTimeZone() ?? "UTC";
    return Utilities.formatDate(v as Date, tz, "yyyy-MM-dd");
  }
  return v === null || v === undefined ? "" : String(v).trim();
}

function oneTicker(v: unknown): string {
  const t = /[\s,;]/.test(toText(v)) ? undefined : parseTickers([toText(v)], 1).tickers[0];
  return t ?? fail(`Neuronix: "${toText(v).slice(0, 20)}" is not a ticker.`);
}

function datasetArg(v: unknown, fallback: DatasetDef): DatasetDef {
  const id = toText(v).toLowerCase();
  if (!id) return fallback;
  try {
    return getDataset(id);
  } catch {
    return fail(`Neuronix: unknown dataset "${id.slice(0, 30)}".`);
  }
}

function optionsFor(ds: DatasetDef, given: Record<string, unknown>): Options {
  try {
    return normalizeOptions(ds, given, Date.now());
  } catch (err) {
    return fail(`Neuronix: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** =NEURONIX(ticker or range, field, [dataset]) */
export function neuronixValue(ticker: In, field: In, dataset?: In): Out {
  const name = toText(field);
  if (!name) fail("Neuronix: name a field, for example \"pe_ratio\" or \"price\".");
  const ds = datasetArg(dataset, defaultDatasetFor(name));
  if (ds.layout !== "wide") fail(`Neuronix: ${ds.label} has many rows per ticker; use NEURONIX_TABLE.`);
  const opts = optionsFor(ds, {});
  const rt = formulaRuntime();

  const grid: unknown[][] = Array.isArray(ticker) ? (ticker as unknown[][]) : [[ticker]];
  const wanted = grid.flat().map(toText).filter(Boolean);
  const tickers = parseTickers(wanted, FORMULA_MAX_TICKERS + 1).tickers;
  if (tickers.length > FORMULA_MAX_TICKERS) fail(`Neuronix: at most ${FORMULA_MAX_TICKERS} tickers per formula.`);
  if (tickers.length === 0) return Array.isArray(ticker) ? grid.map((row) => row.map(() => "")) : "";

  const fetched = run(rt, () => runSync(fetchForFormula(rt, ds, tickers, opts), handleEffect));
  const byTicker = new Map(fetched.map((f) => [f.ticker, f]));
  const notes = { missing: [] as string[] };

  const valueFor = (raw: unknown): Cell => {
    const text = toText(raw);
    if (!text) return "";
    const t = parseTickers([text], 1).tickers[0];
    const f = t ? byTicker.get(t) : undefined;
    if (!f) return `#N/A: not a ticker`;
    if (!f.ok) return `#N/A: ${f.message}`;
    const picked = pickField(ds.shape(f.data, opts), name);
    if (picked.found) return formulaCell(picked.value);
    notes.missing = picked.suggestions;
    return "#N/A: no such field";
  };

  if (!Array.isArray(ticker)) {
    const v = valueFor(ticker);
    if (v === "#N/A: no such field") {
      fail(`Neuronix: ${ds.label} has no field "${name}". Try: ${notes.missing.join(", ")}`);
    }
    if (typeof v === "string" && v.startsWith("#N/A: ")) fail(`Neuronix: ${v.slice(6)}`);
    return v;
  }
  return grid.map((row) => row.map(valueFor));
}

function tableFor(ds: DatasetDef, ticker: In, given: Record<string, unknown>, header: boolean): Cell[][] {
  const t = oneTicker(ticker);
  const opts = optionsFor(ds, given);
  const rt = formulaRuntime();
  const [f] = run(rt, () => runSync(fetchForFormula(rt, ds, [t], opts), handleEffect));
  if (!f) return fail("Neuronix: no answer.");
  if (!f.ok) return fail(`Neuronix: ${t} ${f.message}`);
  const flat = ds.shape(f.data, opts);
  if (flat.rows.length === 0) return [[flat.note ?? "no rows"]];
  const cols = flat.columns.slice(0, 100);
  const rows = flat.rows.slice(0, 5000).map((r) => cols.map((c) => formulaCell(r[c] ?? null) ?? ""));
  return header ? [cols.map((c) => formulaCell(c) ?? ""), ...rows] : rows;
}

/** Named options of a dataset, in the order the formula takes them. */
function positional(ds: DatasetDef, values: In[]): Record<string, unknown> {
  const given: Record<string, unknown> = {};
  ds.options.forEach((o, i) => {
    const v = values[i];
    if (v !== undefined && toText(v) !== "") given[o.id] = toText(v);
  });
  return given;
}

/** =NEURONIX_TABLE(ticker, dataset, [option1], [option2], [option3], [option4]) */
export function neuronixTable(ticker: In, dataset: In, ...options: In[]): Cell[][] {
  const ds = datasetArg(dataset, getDataset("ratios"));
  return tableFor(ds, ticker, positional(ds, options), true);
}

/** =NEURONIX_HISTORY(ticker, [start], [end]) */
export function neuronixHistory(ticker: In, start?: In, end?: In): Cell[][] {
  const ds = getDataset("history");
  return tableFor(ds, ticker, positional(ds, [start, end]), true);
}

/** Option names per dataset, for the help text. */
export function formulaOptionOrder(ds: DatasetDef): string {
  return ds.options.map((o) => o.label.toLowerCase()).join(", ");
}
