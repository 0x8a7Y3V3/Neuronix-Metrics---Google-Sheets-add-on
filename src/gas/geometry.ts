// Rectangle helpers for placing tables. Pure, so they are unit-tested.

export interface Rect {
  row: number;
  col: number;
  rows: number;
  cols: number;
}

/** Parts of `next` that lie outside `prev` (at most two rectangles). */
export function extraArea(prev: Rect | null, next: Rect): Rect[] {
  if (!prev || prev.row !== next.row || prev.col !== next.col) return [next];
  const out: Rect[] = [];
  if (next.cols > prev.cols) {
    out.push({ row: next.row, col: next.col + prev.cols, rows: next.rows, cols: next.cols - prev.cols });
  }
  if (next.rows > prev.rows) {
    const cols = Math.min(prev.cols, next.cols);
    if (cols > 0) out.push({ row: next.row + prev.rows, col: next.col, rows: next.rows - prev.rows, cols });
  }
  return out;
}

/** Parts of `prev` that `next` no longer covers, to be cleared. */
export function leftoverArea(prev: Rect, next: Rect): Rect[] {
  if (prev.row !== next.row || prev.col !== next.col) return [prev];
  const out: Rect[] = [];
  if (prev.cols > next.cols) {
    out.push({ row: prev.row, col: prev.col + next.cols, rows: prev.rows, cols: prev.cols - next.cols });
  }
  if (prev.rows > next.rows) {
    const cols = Math.min(prev.cols, next.cols);
    if (cols > 0) out.push({ row: prev.row + next.rows, col: prev.col, rows: prev.rows - next.rows, cols });
  }
  return out;
}

/** Column letters for a 1-based column number. */
export function columnLetters(col: number): string {
  let n = col;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function a1(rect: Rect): string {
  const start = `${columnLetters(rect.col)}${rect.row}`;
  const end = `${columnLetters(rect.col + rect.cols - 1)}${rect.row + rect.rows - 1}`;
  return start === end ? start : `${start}:${end}`;
}
