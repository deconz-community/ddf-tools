/**
 * The archive npm would publish: the package copied to a temporary directory
 * (so its own `dist` is left alone), built there with `vp pack`, packed with
 * `npm pack`, then installed in a temporary project and imported by its package
 * name, in a separate Node process (Node 22 in CI).
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const packageDir = resolve(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
let workDir: string;
let archiveFiles: string[];

/** Runs `source` as an ES module in a fresh Node process, inside the temporary project. */
function runNode(source: string): string {
  return execFileSync(process.execPath, ["--input-type=module", "--eval", source], {
    cwd: workDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "api-client-archive-"));
  // Everything but the installed and built files: `npm pack` picks what it publishes.
  const staging = join(workDir, "package");
  cpSync(packageDir, staging, {
    recursive: true,
    filter: (source) => !["node_modules", "dist"].includes(basename(source)),
  });
  execFileSync("vp", ["pack", "--out-dir", join(staging, "dist")], {
    cwd: packageDir,
    stdio: "pipe",
  });
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--pack-destination", workDir], {
      cwd: staging,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  ) as [{ filename: string; files: { path: string }[] }];
  archiveFiles = packed.files.map((file) => file.path).sort();

  // Install the archive and its one dependency, as npm would.
  const installed = join(workDir, "node_modules", "@deconz-community", "api-client");
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", [
    "-xzf",
    join(workDir, packed.filename),
    "-C",
    installed,
    "--strip-components=1",
  ]);
  symlinkSync(
    realpathSync(join(packageDir, "node_modules", "zod")),
    join(workDir, "node_modules", "zod"),
  );
}, 300_000);

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

describe("published archive", () => {
  it("is public and contains only dist, package.json and the README", () => {
    expect(manifest.private).toBeUndefined();
    expect(archiveFiles).toContain("package.json");
    expect(archiveFiles).toContain("README.md");
    expect(archiveFiles).toContain("dist/gateway/node.js");
    for (const file of archiveFiles) {
      expect(file).toMatch(/^(dist\/.+|package\.json|README\.md|LICENSE)$/);
    }
  });

  it("imports the three entries by package name", () => {
    const output = runNode(`
      const store = await import("@deconz-community/api-client/store");
      const gateway = await import("@deconz-community/api-client/gateway");
      const node = await import("@deconz-community/api-client/gateway/node");
      console.log(JSON.stringify({
        sharedError: store.ApiError === gateway.ApiError && gateway.ApiError === node.ApiError,
        createStoreClient: typeof store.createStoreClient,
        createGatewayClient: typeof gateway.createGatewayClient,
        findGateway: typeof gateway.findGateway,
        discoverSsdp: typeof node.discoverSsdp,
      }));
    `);
    expect(JSON.parse(output)).toEqual({
      sharedError: true,
      createStoreClient: "function",
      createGatewayClient: "function",
      findGateway: "function",
      discoverSsdp: "function",
    });
  });

  it("loads no node: module from /gateway", () => {
    const output = runNode(`
      import { builtinModules, registerHooks } from "node:module";
      const builtins = new Set(builtinModules);
      const loaded = [];
      registerHooks({
        resolve(specifier, context, next) {
          if (specifier.startsWith("node:") || builtins.has(specifier)) loaded.push(specifier);
          return next(specifier, context);
        },
      });
      await import("@deconz-community/api-client/gateway");
      console.log(JSON.stringify(loaded));
    `);
    expect(JSON.parse(output)).toEqual([]);
  });
});
