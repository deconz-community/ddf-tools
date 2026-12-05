import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { defineEndpoint } from "../src/core/endpoint.js";
import * as gateway from "../src/gateway/index.js";
import * as store from "../src/store/index.js";

const health = defineEndpoint({
  method: "GET",
  path: "/health",
  description: "Whether the service answers.",
  category: "Health",
  destructive: false,
  params: {},
  response: { type: "json", schema: z.object({ status: z.string() }) },
});

describe("isEndpoint", () => {
  it("recognises an endpoint made by defineEndpoint, and a spread copy of it", () => {
    expect(store.isEndpoint(health)).toBe(true);
    expect(store.isEndpoint({ ...health, path: "/raw" + health.path })).toBe(true);
  });

  it("refuses a literal with the same fields, a schema and non-objects", () => {
    expect(store.isEndpoint(Object.fromEntries(Object.entries(health)))).toBe(false);
    expect(store.isEndpoint(z.object({}))).toBe(false);
    expect(store.isEndpoint(null)).toBe(false);
    expect(store.isEndpoint("health")).toBe(false);
  });

  it("recognises the mark of another copy of the package", () => {
    const fromAnotherCopy = { [Symbol.for("@deconz-community/api-client/endpoint")]: true };
    expect(gateway.isEndpoint(fromAnotherCopy)).toBe(true);
  });

  it("is the same function from /store and /gateway", () => {
    expect(gateway.isEndpoint).toBe(store.isEndpoint);
    expect(gateway.isEndpoint(store.health.get)).toBe(true);
  });

  it("keeps the mark out of Object.keys and JSON", () => {
    expect(Object.keys(health).sort()).toEqual(
      ["category", "description", "destructive", "method", "params", "path", "response"].sort(),
    );
    expect(Object.getOwnPropertySymbols(health)).toHaveLength(1);
    expect(JSON.stringify({ ...health, response: undefined })).not.toContain("api-client/endpoint");
  });

  it("finds every endpoint of the store and gateway modules, and nothing else", () => {
    for (const [name, entry] of [
      ["store", store],
      ["gateway", gateway],
    ] as const) {
      const modules = Object.values(entry).filter(
        (value): value is Record<string, unknown> =>
          typeof value === "object" && value !== null && !store.isEndpoint(value),
      );
      const found = modules.flatMap((module) =>
        Object.values(module).filter((value) => store.isEndpoint(value)),
      );
      expect(found.length, name).toBeGreaterThan(0);
      for (const endpoint of found) {
        expect(typeof endpoint.method, name).toBe("string");
        expect(typeof endpoint.path, name).toBe("string");
      }
    }
  });
});
