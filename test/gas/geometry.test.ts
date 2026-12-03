import { describe, expect, it } from "vitest";
import { a1, columnLetters, extraArea, leftoverArea } from "../../src/gas/geometry";

describe("geometry", () => {
  const prev = { row: 2, col: 3, rows: 5, cols: 4 };

  it("finds the new cells a bigger table needs", () => {
    expect(extraArea(prev, { ...prev, rows: 7, cols: 6 })).toEqual([
      { row: 2, col: 7, rows: 7, cols: 2 },
      { row: 7, col: 3, rows: 2, cols: 4 },
    ]);
    expect(extraArea(prev, prev)).toEqual([]);
    expect(extraArea(null, prev)).toEqual([prev]);
  });

  it("finds the old cells a smaller table leaves behind", () => {
    expect(leftoverArea(prev, { ...prev, rows: 3, cols: 2 })).toEqual([
      { row: 2, col: 5, rows: 5, cols: 2 },
      { row: 5, col: 3, rows: 2, cols: 2 },
    ]);
    expect(leftoverArea(prev, prev)).toEqual([]);
  });

  it("writes A1 notation", () => {
    expect([1, 26, 27, 52, 703].map(columnLetters)).toEqual(["A", "Z", "AA", "AZ", "AAA"]);
    expect(a1(prev)).toBe("C2:F6");
    expect(a1({ row: 1, col: 1, rows: 1, cols: 1 })).toBe("A1");
  });
});
