/**
 * The packed output, built by `vp pack` into a temporary directory: the
 * entries exist, `/gateway` loads no Node module, and every entry shares one
 * `ApiError` class.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const packageDir = resolve(import.meta.dirname, "..");
let outDir: string;

beforeAll(() => {
  // Inside the package, so that the output resolves `zod` from its node_modules.
  outDir = mkdtempSync(join(packageDir, "node_modules", ".pack-"));
  execFileSync("vp", ["pack", "--out-dir", outDir], { cwd: packageDir, stdio: "pipe" });
}, 120_000);

afterAll(() => {
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

/** Every file an entry loads, following its relative imports. */
function graphOf(entry: string): { files: string[]; bare: string[] } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const source = readFileSync(file, "utf8");
    // Bundled ESM: one import or re-export statement per line.
    for (const match of source.matchAll(
      /^(?:import|export)\b[^;"']*?(?:from\s*)?["']([^"']+)["'];?$/gm,
    )) {
      const specifier = match[1]!;
      if (specifier.startsWith(".")) visit(resolve(file, "..", specifier));
      else bare.add(specifier);
    }
  };
  visit(join(outDir, entry));
  return { files: [...files].map((file) => relative(outDir, file)), bare: [...bare] };
}

describe("packed output", () => {
  it("produces the store, gateway and gateway/node entries with their types", () => {
    const files = readdirSync(outDir, { recursive: true }).map(String);
    for (const file of [
      "store.js",
      "store.d.ts",
      "gateway.js",
      "gateway.d.ts",
      "gateway/node.js",
      "gateway/node.d.ts",
    ]) {
      expect(files).toContain(file);
    }
  });

  it("loads no node: module from /gateway, and dgram only from /gateway/node", () => {
    const gateway = graphOf("gateway.js");
    expect(gateway.bare.filter((name) => name.startsWith("node:"))).toEqual([]);
    expect(gateway.bare).toEqual(["zod"]);
    expect(graphOf("gateway/node.js").bare).toContain("node:dgram");
  });

  it("shares one ApiError class between /store and /gateway", async () => {
    const store = await import(pathToFileURL(join(outDir, "store.js")).href);
    const gateway = await import(pathToFileURL(join(outDir, "gateway.js")).href);
    const node = await import(pathToFileURL(join(outDir, "gateway/node.js")).href);
    expect(gateway.ApiError).toBe(store.ApiError);
    expect(node.ApiError).toBe(store.ApiError);

    const client = gateway.createGatewayClient({
      baseUrl: "http://gateway.test",
      apiKey: "KEY",
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    const error = await client.request(gateway.light.list).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(store.ApiError);
  });
});
