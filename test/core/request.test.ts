import { describe, expect, it } from "vitest";
import { buildRequest, classifyResponse, datasetRequest, getDataset, redact } from "../../src/core";
import { json, runtime } from "../helpers/fakeHost";

const rt = runtime();

describe("requests", () => {
  it("builds the URL and puts the key in a header, not the URL", () => {
    const req = datasetRequest(rt.client, rt.key, getDataset("ratios"), "BRK.B");
    expect(req.url).toBe("https://api.example.com/api/v1/companies/BRK.B/ratios/");
    expect(req.headers.Authorization).toBe("Bearer k_test1");
    expect(req.url).not.toContain(rt.key);
  });

  it("sends a bare key when the scheme is empty", () => {
    const req = buildRequest({ ...rt.client, authHeader: "X-Key", authScheme: "" }, "k_test1", "/x");
    expect(req.headers["X-Key"]).toBe("k_test1");
  });

  it("escapes odd tickers", () => {
    expect(datasetRequest(rt.client, rt.key, getDataset("news"), "^GSPC").url).toContain("/companies/%5EGSPC/news/");
  });
});

describe("classifyResponse", () => {
  it.each([
    [json(200, { a: 1 }), "ok"],
    [json(404, {}), "not-found"],
    [json(401, {}), "auth"],
    [json(403, {}), "auth"],
    [json(402, {}), "quota"],
    [json(429, {}), "retry"],
    [json(503, {}), "retry"],
    [{ status: 0, headers: {}, body: "" }, "error"],
    [json(400, { detail: "bad ticker" }), "error"],
  ])("maps %j", (res, kind) => {
    expect(classifyResponse(res, rt.key).kind).toBe(kind);
  });

  it("flags a 200 that is not JSON", () => {
    expect(classifyResponse({ status: 200, headers: {}, body: "<html>" }, rt.key)).toMatchObject({
      kind: "error",
      code: "bad-response",
    });
  });

  it("reads Retry-After in seconds, case-insensitively, capped at a minute", () => {
    expect(classifyResponse(json(429, {}, { "Retry-After": "5" }), rt.key)).toMatchObject({ retryAfterMs: 5000 });
    expect(classifyResponse(json(429, {}, { "retry-after": "600" }), rt.key)).toMatchObject({ retryAfterMs: 60000 });
    expect(classifyResponse(json(429, {}, { "retry-after": "soon" }), rt.key)).not.toHaveProperty("retryAfterMs", 1);
  });

  it("never repeats the key in a message", () => {
    const o = classifyResponse(json(401, { detail: "key k_test1 is not valid" }), rt.key);
    expect(o).toMatchObject({ kind: "auth", message: "key [key] is not valid" });
  });

  it("redacts only keys long enough to be meaningful", () => {
    expect(redact("abc", "ab")).toBe("abc");
    expect(redact("x secretkey y", "secretkey")).toBe("x [key] y");
  });
});

describe("the API's own error and quota format", () => {
  const body = (code: string, retryable: boolean) => ({
    schema_version: 1,
    error: { code, message: `${code} happened`, retryable },
    meta: { units_charged: 0 },
  });

  it("treats used-up units as final, not as a rate limit to retry", () => {
    const res = json(429, body("API_QUOTA_EXHAUSTED", false), { "X-Neuronix-Quota-Remaining": "3", "X-Neuronix-Quota-Reset": "2027-01-01T00:00:00Z" });
    expect(classifyResponse(res, rt.key)).toEqual({
      kind: "quota",
      message: "API_QUOTA_EXHAUSTED happened",
      quota: { remaining: 3, reset: "2027-01-01T00:00:00Z" },
    });
  });

  it("retries a real rate limit and reads the nested message elsewhere", () => {
    expect(classifyResponse(json(429, body("API_RATE_LIMITED", true), { "Retry-After": "12" }), rt.key)).toEqual({
      kind: "retry",
      reason: "rate-limit",
      retryAfterMs: 12000,
    });
    expect(classifyResponse(json(403, body("SUBSCRIPTION_REQUIRED", false)), rt.key)).toMatchObject({
      kind: "auth",
      code: "forbidden",
      message: "SUBSCRIPTION_REQUIRED happened",
    });
  });

  it("reports units left on success", () => {
    expect(classifyResponse(json(200, { a: 1 }, { "x-neuronix-quota-remaining": "9876" }), rt.key)).toEqual({
      kind: "ok",
      data: { a: 1 },
      quota: { remaining: 9876 },
    });
  });
});
