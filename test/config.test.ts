import { describe, expect, it } from "vitest";
import { exportedFunctionNames, normalizeConfig } from "../scripts/lib/config.mjs";

describe("normalizeConfig", () => {
  it("accepts a minimal config and fills defaults", () => {
    expect(normalizeConfig({ apiOrigin: "https://api.example.com" })).toEqual({
      apiOrigin: "https://api.example.com",
      apiBasePath: "/api/v1",
      authHeader: "Authorization",
      authScheme: "Bearer",
    });
  });

  it("reduces the origin to scheme and host", () => {
    expect(normalizeConfig({ apiOrigin: "https://api.example.com/" }).apiOrigin).toBe(
      "https://api.example.com",
    );
  });

  it("allows a bare-key scheme", () => {
    const c = normalizeConfig({ apiOrigin: "https://api.example.com", authHeader: "X-Key", authScheme: "" });
    expect(c.authHeader).toBe("X-Key");
    expect(c.authScheme).toBe("");
  });

  it.each([
    [{}, "required"],
    [{ apiOrigin: "http://api.example.com" }, "https"],
    [{ apiOrigin: "https://user:pw@api.example.com" }, "credentials"],
    [{ apiOrigin: "https://api.example.com/v1" }, "origin only"],
    [{ apiOrigin: "not a url" }, "valid URL"],
    [{ apiOrigin: "https://api.example.com", apiBasePath: "api/v1" }, "apiBasePath"],
    [{ apiOrigin: "https://api.example.com", apiBasePath: "/api/v1/" }, "apiBasePath"],
    [{ apiOrigin: "https://api.example.com", authHeader: "Bad Header" }, "authHeader"],
    [{ apiOrigin: "https://api.example.com", authScheme: "two words" }, "authScheme"],
  ])("rejects %j", (raw, message) => {
    expect(() => normalizeConfig(raw)).toThrow(message);
  });

  it("rejects non-objects", () => {
    expect(() => normalizeConfig(null)).toThrow("JSON object");
  });
});

describe("exportedFunctionNames", () => {
  it("finds exported functions only", () => {
    const src = "export function onOpen() {}\nfunction helper() {}\nexport const x = 1;\nexport function a1(b) {}";
    expect(exportedFunctionNames(src)).toEqual(["onOpen", "a1"]);
  });
});
