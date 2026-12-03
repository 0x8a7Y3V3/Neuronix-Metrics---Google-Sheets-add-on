import type { DatasetDef, Options } from "./datasets";
import type { FlatTable } from "./flatten";
import { describeOptions } from "./options";
import type { Cell } from "./types";

export type TickerStatusCode = "ok" | "cached" | "not-found" | "error" | "not-fetched";

export interface TickerStatus {
  ticker: string;
  status: TickerStatusCode;
  message?: string;
}

export interface TableData {
  caption: string;
  header: string[];
  rows: Cell[][];
}

const MAX_TEXT = 2000;
const MAX_COLUMNS = 250;
const MAX_ROWS = 20_000;
const NUMBER_LIKE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const RESERVED = new Set(["ticker", "status"]);

/**
 * Makes a value safe to write into a cell. Text that a spreadsheet would read
 * as a formula gets a leading apostrophe, so data from the API can never run
 * as a formula; control characters go and very long text is cut.
 */
export function cleanCell(v: Cell): Cell {
  if (typeof v !== "string") return v;
  // eslint-disable-next-line no-control-regex
  let s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  if (s.length > MAX_TEXT) s = `${s.slice(0, MAX_TEXT)}…`;
  if (/^[=+\-@\t\r]/.test(s) && !NUMBER_LIKE.test(s)) s = `'${s}`;
  return s;
}

export function statusText(s: TickerStatus): string {
  switch (s.status) {
    case "ok":
      return "ok";
    case "cached":
      return "ok (cached)";
    case "not-found":
      return s.message ? `not found: ${s.message}` : "not found";
    case "error":
      return `error: ${s.message ?? "unknown"}`;
    case "not-fetched":
      return `not fetched${s.message ? `: ${s.message}` : ""}`;
  }
}

export function formatUtc(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function dataColumnName(c: string): string {
  return RESERVED.has(c) ? `data.${c}` : c;
}

export function buildTable(
  dataset: DatasetDef,
  entries: Array<{ status: TickerStatus; data?: unknown }>,
  fetchedAtMs: number,
  opts: Options = {},
): TableData {
  const flats: Array<FlatTable | null> = entries.map((e) =>
    e.data !== undefined && (e.status.status === "ok" || e.status.status === "cached") ? dataset.shape(e.data, opts) : null,
  );

  const seen = new Set<string>();
  const cols: string[] = [];
  for (const f of flats) {
    if (!f) continue;
    for (const c of f.columns) if (!seen.has(c)) (seen.add(c), cols.push(c));
  }
  const kept = cols.slice(0, MAX_COLUMNS);

  const rows: Cell[][] = [];
  entries.forEach((e, i) => {
    const flat = flats[i];
    const lead: Cell[] = [cleanCell(e.status.ticker), cleanCell(statusText(e.status))];
    if (flat && flat.rows.length > 0) {
      for (const r of flat.rows) rows.push([...lead, ...kept.map((c) => cleanCell(r[c] ?? null))]);
    } else if (flat) {
      rows.push([lead[0] ?? null, cleanCell(`ok (${flat.note ?? "no rows"})`), ...kept.map(() => null)]);
    } else {
      rows.push([...lead, ...kept.map(() => null)]);
    }
  });

  const notes: string[] = [];
  if (cols.length > kept.length) notes.push(`${cols.length - kept.length} columns left out`);
  if (rows.length > MAX_ROWS) notes.push(`${rows.length - MAX_ROWS} rows left out`);
  const described = describeOptions(dataset, opts);
  const caption =
    `Neuronix Metrics · ${dataset.label}${described ? ` (${described})` : ""} · fetched ${formatUtc(fetchedAtMs)}` +
    (notes.length ? ` · ${notes.join(", ")}` : "");

  return { caption, header: ["ticker", "status", ...kept.map(dataColumnName)], rows: rows.slice(0, MAX_ROWS) };
}
