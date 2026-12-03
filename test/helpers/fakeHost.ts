import { DEFAULT_LIMITS, type Effect, type HttpRequest, type HttpResponse, type Runtime } from "../../src/core";

export const runtime = (overrides: Partial<Runtime["limits"]> = {}): Runtime => ({
  client: { origin: "https://api.example.com", basePath: "/api/v1", authHeader: "Authorization", authScheme: "Bearer" },
  key: "k_test1",
  limits: { ...DEFAULT_LIMITS, ...overrides },
});

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers,
  body: JSON.stringify(body),
});

/** Answers effects in memory, with a clock that moves only when asked to sleep. */
export class FakeHost {
  clock = 1_700_000_000_000;
  cache = new Map<string, string>();
  sleeps: number[] = [];
  sent: HttpRequest[] = [];
  batches: number[] = [];

  constructor(public responder: (req: HttpRequest, n: number) => HttpResponse = () => json(200, {})) {}

  handle = (e: Effect): unknown => {
    switch (e.kind) {
      case "now":
        return this.clock;
      case "sleep":
        this.sleeps.push(e.ms);
        this.clock += e.ms;
        return undefined;
      case "http":
        this.batches.push(e.requests.length);
        return e.requests.map((r) => {
          this.sent.push(r);
          return this.responder(r, this.sent.length);
        });
      case "cache-get":
        return e.keys.map((k) => this.cache.get(k) ?? null);
      case "cache-put":
        for (const en of e.entries) this.cache.set(en.key, en.value);
        return undefined;
    }
  };
}

/** The ticker in a dataset request URL. */
export const tickerOf = (req: HttpRequest): string => decodeURIComponent(req.url.split("/companies/")[1]?.split("/")[0] ?? "");
