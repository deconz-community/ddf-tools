import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"));

describe("package manifest", () => {
  it("publishes only the store entry, as side-effect-free ESM, for Node 22 and later", () => {
    expect(Object.keys(manifest.exports)).toEqual(["./store", "./package.json"]);
    expect(manifest.exports["./store"]).toEqual({
      types: "./dist/store.d.ts",
      import: "./dist/store.js",
    });
    expect(manifest).toMatchObject({
      type: "module",
      sideEffects: false,
      files: ["dist"],
      engines: { node: ">=22" },
    });
    expect(manifest.main).toBeUndefined();
  });

  it("keeps zod as a runtime dependency and stays private until its 1.0.0", () => {
    expect(manifest.dependencies).toEqual({ zod: expect.stringMatching(/^\^4\./) });
    expect(manifest).toMatchObject({ private: true, version: "0.0.0" });
  });
});
