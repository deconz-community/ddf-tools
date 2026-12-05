import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import config from "../vite.config.ts";

const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"));

describe("package manifest", () => {
  it("publishes the store and gateway entries, as side-effect-free ESM, for Node 22 and later", () => {
    expect(Object.keys(manifest.exports)).toEqual([
      "./store",
      "./gateway",
      "./gateway/node",
      "./package.json",
    ]);
    expect(manifest.exports["./store"]).toEqual({
      types: "./dist/store.d.ts",
      import: "./dist/store.js",
    });
    expect(manifest.exports["./gateway"]).toEqual({
      types: "./dist/gateway.d.ts",
      import: "./dist/gateway.js",
    });
    expect(manifest.exports["./gateway/node"]).toEqual({
      types: "./dist/gateway/node.d.ts",
      import: "./dist/gateway/node.js",
    });
    expect(manifest).toMatchObject({
      type: "module",
      sideEffects: false,
      files: ["dist"],
      engines: { node: ">=22" },
    });
    expect(manifest.main).toBeUndefined();
  });

  it("keeps zod as its only runtime dependency and publishes publicly", () => {
    expect(manifest.dependencies).toEqual({ zod: expect.stringMatching(/^\^4\./) });
    expect(manifest.private).toBeUndefined();
    expect(manifest.publishConfig).toEqual({ access: "public" });
  });
});

describe("test code", () => {
  const published = JSON.stringify({ exports: manifest.exports, files: manifest.files });

  it("keeps the fake plugin and record-fixtures out of the exports and published files", () => {
    expect(published).not.toMatch(/test|scripts|testing|fixture/);
    expect(Object.keys(manifest.exports)).not.toContain("./testing");
  });

  it("only packs entries from src", () => {
    const pack = config.pack as { entry?: Record<string, string> } | undefined;
    const entries = Object.values(pack?.entry ?? {});
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) expect(entry).toMatch(/^src\//);
  });
});
