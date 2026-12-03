import { describe, expect, it } from "vitest";
import {
  MAX_PARTS,
  PART_CHARS,
  encodeEntries,
  fetchMany,
  readCached,
  runAsync,
  runSync,
  writeCached,
  type HttpRequest,
} from "../../src/core";
import { FakeHost, json, runtime } from "../helpers/fakeHost";

const req = (n: number): HttpRequest => ({ method: "GET", url: `https://api.example.com/r/${n}`, headers: {} });

describe("cache entries", () => {
  it("stores small results under one key", () => {
    expect(encodeEntries("k", { a: 1 }, 60)).toEqual([{ key: "k", value: 'v:{"a":1}', ttlSeconds: 60 }]);
  });

  it("splits large results into parts and reads them back", () => {
    const big = { text: "y".repeat(PART_CHARS * 2) };
    const entries = encodeEntries("k", big, 60);
    expect(entries[0]?.value).toBe("p:3");
    expect(entries).toHaveLength(4);

    const host = new FakeHost();
    runSync(writeCached("k", big, 60), host.handle);
    expect(runSync(readCached(["k", "missing"]), host.handle)).toEqual([{ hit: true, data: big }, { hit: false }]);
  });

  it("refuses results that are too large and treats damage as a miss", () => {
    expect(encodeEntries("k", "z".repeat(PART_CHARS * (MAX_PARTS + 1)), 60)).toEqual([]);
    const host = new FakeHost();
    host.cache.set("a", "v:{broken");
    host.cache.set("b", "p:2");
    host.cache.set("b#0", "[1,");
    expect(runSync(readCached(["a", "b"]), host.handle)).toEqual([{ hit: false }, { hit: false }]);
  });
});

describe("fetchMany", () => {
  it("returns parsed results in order, in batches", () => {
    const host = new FakeHost((r) => json(200, { url: r.url }));
    const out = runSync(fetchMany(runtime({ batchSize: 2 }), [req(1), req(2), req(3)], []), host.handle);
    expect(out.map((o) => (o.kind === "ok" ? (o.data as { url: string }).url.slice(-1) : o.kind))).toEqual(["1", "2", "3"]);
    expect(host.batches).toEqual([2, 1]);
    expect(host.sleeps).toEqual([]);
  });

  it("retries rate limits after the hinted wait", () => {
    const host = new FakeHost((_r, n) => (n === 1 ? json(429, {}, { "Retry-After": "3" }) : json(200, { ok: true })));
    const out = runSync(fetchMany(runtime(), [req(1)], []), host.handle);
    expect(out[0]).toEqual({ kind: "ok", data: { ok: true } });
    expect(host.sleeps).toEqual([3000]);
  });

  it("gives up after the retry limit with a clear error", () => {
    const host = new FakeHost(() => json(503, {}));
    const out = runSync(fetchMany(runtime({ maxRetries: 2 }), [req(1)], []), host.handle);
    expect(out[0]).toMatchObject({ kind: "error", code: "server-error" });
    expect(host.sent).toHaveLength(3);
    expect(host.sleeps).toEqual([1000, 2000]);
  });

  it("stops everything when the key is rejected", () => {
    const host = new FakeHost(() => json(401, { detail: "bad key" }));
    const out = runSync(fetchMany(runtime({ batchSize: 2 }), [req(1), req(2), req(3)], []), host.handle);
    expect(out.map((o) => o.kind)).toEqual(["auth", "auth", "aborted"]);
    expect(host.sent).toHaveLength(2);
  });

  it("paces sends to the per-minute limit, using earlier history", () => {
    const host = new FakeHost(() => json(200, {}));
    const history = [host.clock - 30_000, host.clock - 20_000];
    runSync(fetchMany(runtime({ maxRequestsPerMinute: 3, batchSize: 1 }), [req(1), req(2)], history), host.handle);
    // the first send fits; the second must wait for the oldest earlier send to leave the window
    expect(host.sleeps).toEqual([30_001]);
    expect(history).toHaveLength(4);
  });

  it("runs the same way asynchronously", async () => {
    const host = new FakeHost(() => json(200, { a: 1 }));
    const out = await runAsync(fetchMany(runtime(), [req(1)], []), async (e) => host.handle(e));
    expect(out).toEqual([{ kind: "ok", data: { a: 1 } }]);
  });
});
