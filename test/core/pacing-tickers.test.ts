import { describe, expect, it } from "vitest";
import { backoffMs, delayBeforeSending, parseTickers, pruneHistory } from "../../src/core";

describe("delayBeforeSending", () => {
  it("does not wait with room left", () => {
    expect(delayBeforeSending([0, 1, 2], 10, 5, 10)).toBe(0);
  });

  it("waits until enough old sends leave the window", () => {
    const history = [1000, 2000, 3000, 4000];
    // limit 5, 4 recent, 3 more wanted: the 2 oldest must expire
    expect(delayBeforeSending(history, 10_000, 3, 5)).toBe(2000 + 60_000 - 10_000 + 1);
  });

  it("ignores sends outside the window and caps the request at the limit", () => {
    expect(delayBeforeSending([0], 70_000, 1, 1)).toBe(0);
    expect(delayBeforeSending([], 0, 500, 100)).toBe(0);
  });

  it("prunes and backs off", () => {
    expect(pruneHistory([1, 50_000, 90_000], 100_000)).toEqual([50_000, 90_000]);
    expect([0, 1, 2, 10].map((a) => backoffMs(a, 1000, 20_000))).toEqual([1000, 2000, 4000, 20_000]);
  });
});

describe("parseTickers", () => {
  it("splits, upper-cases and de-duplicates", () => {
    expect(parseTickers("aapl, msft;  brk.b\nAAPL", 10)).toEqual({
      tickers: ["AAPL", "MSFT", "BRK.B"],
      invalid: [],
      duplicates: 1,
      truncated: false,
    });
  });

  it("accepts cell values and reports bad input", () => {
    const r = parseTickers(["voo", null, 42, "not a ticker!!", ""], 10);
    expect(r.tickers).toEqual(["VOO", "42", "NOT", "A"]);
    expect(r.invalid).toEqual(["TICKER!!"]);
  });

  it("stops at the limit", () => {
    const r = parseTickers("A B C D", 2);
    expect(r.tickers).toEqual(["A", "B"]);
    expect(r.truncated).toBe(true);
  });
});
