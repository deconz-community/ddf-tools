// Runs the compiled CLI (`dist/index.js`) with the given arguments, after a
// build when a source is newer than the build: `pnpm start --help`.
// Plain JavaScript: Node takes ~200 ms more to start a TypeScript file.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entry = path.join(cli, "dist/index.js");

/** What the build reads: the CLI and the workspace packages it bundles from source. */
const SOURCES = [
  "src",
  "package.json",
  "vite.config.ts",
  "../api-client/src",
  "../bundler/src",
  "../bundler/index.ts",
  "../validator/src",
  "../validator/index.ts",
].map((source) => path.join(cli, source));

/**
 * The last time a file under `target` was modified, 0 when there is none.
 * @param {string} target
 * @returns {number}
 */
function lastModified(target) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.mtimeMs;
  return Math.max(
    stat.mtimeMs,
    ...fs.readdirSync(target).map((name) => lastModified(path.join(target, name))),
  );
}

const built = lastModified(entry);
if (built === 0 || SOURCES.some((source) => lastModified(source) > built)) {
  process.stderr.write("Building the CLI…\n");
  const build = spawnSync(path.join(cli, "node_modules/.bin/vp"), ["build"], {
    cwd: cli,
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (build.status !== 0) {
    process.stderr.write("The build failed.\n");
    process.exit(build.status ?? 1);
  }
}

// In this process: `process.argv` is `[node, this script, ...arguments]`, as
// the CLI expects, and Ctrl-C and the exit code reach it unchanged.
await import(pathToFileURL(entry).href);
