// A small in-memory stand-in for the Apps Script services the add-on uses,
// enough to load the built Code.js and drive it end to end in Node.
type Value = string | number | boolean;

class FakeRange {
  constructor(private sheet: FakeSheet, private r: number, private c: number, private nr: number, private nc: number) {}
  getRow() { return this.r; }
  getColumn() { return this.c; }
  getNumRows() { return this.nr; }
  getNumColumns() { return this.nc; }
  private each<T>(fn: (row: number, col: number) => T): T[][] {
    return Array.from({ length: this.nr }, (_, i) => Array.from({ length: this.nc }, (_, j) => fn(this.r + i, this.c + j)));
  }
  getValues() { return this.each((r, c) => this.sheet.cells.get(`${r},${c}`) ?? ""); }
  getDisplayValues() { return this.each((r, c) => String(this.sheet.cells.get(`${r},${c}`) ?? "")); }
  getFormulas() { return this.each(() => ""); }
  setValues(values: Value[][]) {
    if (values.length !== this.nr || values.some((row) => row.length !== this.nc)) throw new Error("size mismatch");
    if (this.r + this.nr - 1 > this.sheet.maxRows || this.c + this.nc - 1 > this.sheet.maxCols) throw new Error("out of bounds");
    values.forEach((row, i) => row.forEach((v, j) => {
      const key = `${this.r + i},${this.c + j}`;
      if (v === "") this.sheet.cells.delete(key); else this.sheet.cells.set(key, v);
    }));
    return this;
  }
  clearContent() { this.each((r, c) => this.sheet.cells.delete(`${r},${c}`)); return this; }
  clearFormat() { return this; }
  setFontStyle() { return this; }
  setFontColor() { return this; }
  setFontWeight() { return this; }
  setBackground() { return this; }
}

export class FakeSheet {
  cells = new Map<string, Value>();
  maxRows = 1000;
  maxCols = 26;
  frozen = 0;
  active = { row: 1, col: 1, rows: 1, cols: 1 };
  constructor(public id: number, public name: string) {}
  getSheetId() { return this.id; }
  getName() { return this.name; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  insertRowsAfter(_after: number, n: number) { this.maxRows += n; }
  insertColumnsAfter(_after: number, n: number) { this.maxCols += n; }
  setFrozenRows(n: number) { this.frozen = n; }
  getRange(r: number, c: number, nr = 1, nc = 1) { return new FakeRange(this, r, c, nr, nc); }
  getActiveRange() { return this.getRange(this.active.row, this.active.col, this.active.rows, this.active.cols); }
  value(r: number, c: number) { return this.cells.get(`${r},${c}`); }
}

class FakeProps {
  data = new Map<string, string>();
  getProperty(k: string) { return this.data.get(k) ?? null; }
  setProperty(k: string, v: string) { this.data.set(k, v); return this; }
  deleteProperty(k: string) { this.data.delete(k); return this; }
  getProperties() { return Object.fromEntries(this.data); }
}

export interface FetchCall { url: string; params: { headers: Record<string, string>; followRedirects: boolean } }

export function fakeGas(respond: (url: string) => { status: number; body: unknown }) {
  const sheets: FakeSheet[] = [new FakeSheet(0, "Sheet1")];
  let activeSheet = sheets[0] as FakeSheet;
  const cache = new Map<string, string>();
  const userProps = new FakeProps();
  const docProps = new FakeProps();
  const fetches: FetchCall[] = [];
  const menus: string[] = [];
  let sidebarTab: unknown = null;
  let uuid = 0;

  const toResponse = (url: string) => {
    const r = respond(url);
    return {
      getResponseCode: () => r.status,
      getHeaders: () => ({}),
      getContentText: () => JSON.stringify(r.body),
    };
  };

  const spreadsheet = {
    getSpreadsheetTimeZone: () => "UTC",
    getSheets: () => sheets,
    getSheetByName: (n: string) => sheets.find((s) => s.name === n) ?? null,
    insertSheet: (n: string) => {
      const s = new FakeSheet(sheets.length + 100, n);
      sheets.push(s);
      activeSheet = s;
      return s;
    },
  };

  const globals = {
    console,
    UrlFetchApp: {
      fetchAll: (reqs: Array<FetchCall["params"] & { url: string }>) => {
        reqs.forEach((p) => fetches.push({ url: p.url, params: p }));
        // A status of -1 stands for a request that never got an answer.
        if (reqs.some((p) => respond(p.url).status === -1)) throw new Error("Timeout");
        return reqs.map((p) => toResponse(p.url));
      },
      fetch: (url: string, params: FetchCall["params"]) => (fetches.push({ url, params }), toResponse(url)),
    },
    CacheService: {
      getUserCache: () => ({
        getAll: (keys: string[]) => Object.fromEntries(keys.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
        putAll: (values: Record<string, string>) => Object.entries(values).forEach(([k, v]) => cache.set(k, v)),
      }),
    },
    PropertiesService: { getUserProperties: () => userProps, getDocumentProperties: () => docProps },
    Utilities: {
      sleep: () => undefined,
      getUuid: () => `id-${++uuid}`,
      formatDate: (d: Date) => d.toISOString().slice(0, 10),
    },
    HtmlService: {
      createTemplateFromFile: () => {
        const t: Record<string, unknown> = {};
        t.evaluate = () => ((sidebarTab = t.tab), { setTitle: () => ({}) });
        return t;
      },
    },
    SpreadsheetApp: {
      getUi: () => {
        const menu = { addItem: (label: string) => (menus.push(label), menu), addToUi: () => undefined };
        return { createMenu: () => menu, showSidebar: () => undefined };
      },
      getActive: () => spreadsheet,
      getActiveSheet: () => activeSheet,
      getActiveRange: () => activeSheet.getActiveRange(),
    },
  };

  return {
    globals,
    sheets,
    cache,
    userProps,
    docProps,
    fetches,
    menus,
    sidebarTab: () => sidebarTab,
    setActive: (s: FakeSheet) => (activeSheet = s),
  };
}
