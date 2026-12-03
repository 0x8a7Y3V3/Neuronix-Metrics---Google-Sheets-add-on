// Writes tables into the spreadsheet and remembers where they are, so they
// can be refreshed. Each table's record is a document property: it holds the
// dataset, tickers and location only, never a key or data.
import type { Cell, DatasetId, Options, TableData } from "../core";
import { a1, extraArea, leftoverArea, type Rect } from "./geometry";
import { UserError } from "./settings";

export interface TableRecord {
  id: string;
  sheetId: number;
  rect: Rect;
  dataset: DatasetId;
  tickers: string[];
  /** Checked dataset options; absent in records from before options existed */
  options?: Options;
  updatedAt: number;
}

export interface PlaceResult {
  needsConfirm?: string;
  location?: string;
  id?: string;
}

const RECORD_PREFIX = "neuronix.table.";

function isRecord(v: unknown): v is TableRecord {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return typeof r.id === "string" && typeof r.sheetId === "number" && typeof r.dataset === "string" && Array.isArray(r.tickers);
}

export function loadRecords(): TableRecord[] {
  const props = PropertiesService.getDocumentProperties().getProperties();
  const out: TableRecord[] = [];
  for (const [k, v] of Object.entries(props)) {
    if (!k.startsWith(RECORD_PREFIX)) continue;
    try {
      const parsed: unknown = JSON.parse(v);
      if (isRecord(parsed)) out.push(parsed);
    } catch {
      // ignore damaged records
    }
  }
  return out.sort((x, y) => y.updatedAt - x.updatedAt);
}

export function loadRecord(id: string): TableRecord {
  const raw = PropertiesService.getDocumentProperties().getProperty(RECORD_PREFIX + id);
  const parsed: unknown = raw ? JSON.parse(raw) : null;
  if (!isRecord(parsed)) throw new UserError("That table is no longer tracked.");
  return parsed;
}

function saveRecord(r: TableRecord): void {
  PropertiesService.getDocumentProperties().setProperty(RECORD_PREFIX + r.id, JSON.stringify(r));
}

export function forgetRecord(id: string): void {
  PropertiesService.getDocumentProperties().deleteProperty(RECORD_PREFIX + id);
}

export function findSheet(sheetId: number): GoogleAppsScript.Spreadsheet.Sheet | null {
  return SpreadsheetApp.getActive().getSheets().find((s) => s.getSheetId() === sheetId) ?? null;
}

export function locationOf(r: TableRecord): string | null {
  const sheet = findSheet(r.sheetId);
  return sheet ? `${sheet.getName()}!${a1(r.rect)}` : null;
}

function toValues(t: TableData): Array<Array<string | number | boolean>> {
  const width = Math.max(t.header.length, 1);
  const pad = (row: Cell[]) => {
    const out = row.map((c) => (c === null ? "" : c));
    while (out.length < width) out.push("");
    return out;
  };
  return [pad([t.caption]), pad(t.header), ...t.rows.map(pad)];
}

function clip(sheet: GoogleAppsScript.Spreadsheet.Sheet, r: Rect): Rect | null {
  const rows = Math.min(r.rows, sheet.getMaxRows() - r.row + 1);
  const cols = Math.min(r.cols, sheet.getMaxColumns() - r.col + 1);
  return rows > 0 && cols > 0 ? { row: r.row, col: r.col, rows, cols } : null;
}

function isEmpty(sheet: GoogleAppsScript.Spreadsheet.Sheet, rects: Rect[]): boolean {
  for (const r of rects) {
    const c = clip(sheet, r);
    if (!c) continue;
    const range = sheet.getRange(c.row, c.col, c.rows, c.cols);
    if (range.getValues().some((row) => row.some((v) => v !== ""))) return false;
    if (range.getFormulas().some((row) => row.some((f) => f !== ""))) return false;
  }
  return true;
}

function clearArea(sheet: GoogleAppsScript.Spreadsheet.Sheet, r: Rect): void {
  const c = clip(sheet, r);
  if (c) sheet.getRange(c.row, c.col, c.rows, c.cols).clearContent().clearFormat();
}

function ensureSize(sheet: GoogleAppsScript.Spreadsheet.Sheet, r: Rect): void {
  const needRows = r.row + r.rows - 1 - sheet.getMaxRows();
  if (needRows > 0) sheet.insertRowsAfter(sheet.getMaxRows(), needRows);
  const needCols = r.col + r.cols - 1 - sheet.getMaxColumns();
  if (needCols > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), needCols);
}

function write(sheet: GoogleAppsScript.Spreadsheet.Sheet, rect: Rect, values: Array<Array<string | number | boolean>>): void {
  ensureSize(sheet, rect);
  sheet.getRange(rect.row, rect.col, rect.rows, rect.cols).setValues(values);
  sheet.getRange(rect.row, rect.col, 1, rect.cols).setFontStyle("italic").setFontColor("#5f6368");
  sheet.getRange(rect.row + 1, rect.col, 1, rect.cols).setFontWeight("bold").setBackground("#f1f3f4");
}

function uniqueSheetName(base: string): string {
  const ss = SpreadsheetApp.getActive();
  let name = base;
  for (let i = 2; ss.getSheetByName(name); i++) name = `${base} ${i}`;
  return name;
}

export function placeNew(
  table: TableData,
  dataset: DatasetId,
  label: string,
  tickers: string[],
  options: Options,
  destination: "new-sheet" | "active-cell",
  confirm: boolean,
): PlaceResult {
  const values = toValues(table);
  const width = values[0]?.length ?? 1;
  let sheet: GoogleAppsScript.Spreadsheet.Sheet;
  let rect: Rect;
  if (destination === "new-sheet") {
    sheet = SpreadsheetApp.getActive().insertSheet(uniqueSheetName(`Neuronix ${label}`));
    rect = { row: 1, col: 1, rows: values.length, cols: width };
  } else {
    sheet = SpreadsheetApp.getActiveSheet();
    const at = sheet.getActiveRange();
    rect = { row: at ? at.getRow() : 1, col: at ? at.getColumn() : 1, rows: values.length, cols: width };
    if (!confirm && !isEmpty(sheet, [rect])) {
      return { needsConfirm: `The table needs ${a1(rect)} on ${sheet.getName()}, which already has content. Overwrite it?` };
    }
  }
  write(sheet, rect, values);
  if (destination === "new-sheet") sheet.setFrozenRows(2);
  const record: TableRecord = {
    id: Utilities.getUuid(),
    sheetId: sheet.getSheetId(),
    rect,
    dataset,
    tickers,
    options,
    updatedAt: Date.now(),
  };
  saveRecord(record);
  return { id: record.id, location: `${sheet.getName()}!${a1(rect)}` };
}

export function placeRefresh(record: TableRecord, table: TableData, confirm: boolean): PlaceResult {
  const sheet = findSheet(record.sheetId);
  if (!sheet) throw new UserError("The sheet with this table was deleted. Forget the table or import it again.");
  const values = toValues(table);
  const next: Rect = { row: record.rect.row, col: record.rect.col, rows: values.length, cols: values[0]?.length ?? 1 };
  if (!confirm && !isEmpty(sheet, extraArea(record.rect, next))) {
    return { needsConfirm: `The refreshed table is bigger and would overwrite content next to ${a1(record.rect)}. Overwrite it?` };
  }
  for (const r of leftoverArea(record.rect, next)) clearArea(sheet, r);
  write(sheet, next, values);
  saveRecord({ ...record, rect: next, updatedAt: Date.now() });
  return { id: record.id, location: `${sheet.getName()}!${a1(next)}` };
}
