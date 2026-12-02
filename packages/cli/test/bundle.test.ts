import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import process from "node:process";
import { join, resolve } from "node:path";
import { Command } from "@commander-js/extra-typings";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { bundleCommand, type BundleCommandDependencies } from "../src/bundle.js";
import { captureOutput, createStoreWithAuthor, runCli, storeUrl } from "./support.js";

const devices = resolve(import.meta.dirname, "../../vscode-extension/sample-data/devices");
const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup() {
  const author = createStoreWithAuthor();
  cleanups.push(() => author.store.client.close());
  const directory = await mkdtemp(join(tmpdir(), "ddf-cli-bundle-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  await cp(devices, directory, { recursive: true });
  const output = captureOutput();
  cleanups.push(output.restore);

  async function runWith(dependencies: BundleCommandDependencies, ...args: string[]) {
    const command = new Command();
    bundleCommand(command, { fetch: author.fetch, env: {}, ...dependencies });
    await command.parseAsync(
      [
        "node",
        "test",
        "bundle",
        join(directory, "ikea/starkvind_air_purifier.json"),
        "--file-modified-method",
        "mtime",
        "--private-key",
        author.privateKey,
        ...args,
      ],
      { from: "node" },
    );
  }
  const run = (...args: string[]) => runWith({}, ...args);

  const bundleIds = () =>
    (author.store.client.prepare("SELECT id FROM bundles").all() as Array<{ id: string }>).map(
      ({ id }) => id,
    );
  /** Spinner and console lines, with the temporary directory replaced by `<dir>`. */
  const lines = () => output.stderr.map((line) => line.replaceAll(directory, "<dir>"));

  return { ...author, output, run, runWith, bundleIds, lines, directory };
}

// Each test builds and validates a real bundle, which is slow when the whole suite runs.
describe("bundle --upload", { timeout: 30_000 }, () => {
  it("uploads the bundle and prints its download URL", async () => {
    const { secret, run, bundleIds, lines, output } = await setup();

    await run("--upload", "--store-url", storeUrl, "--store-token", secret);

    const [id] = bundleIds();
    expect(id).toBeDefined();
    expect(lines()).toEqual([
      "- Starting Bundler",
      "- Loading 1 files from disk",
      "- Pre-validating source files",
      "ℹ [<dir>/ikea/starkvind_air_purifier.json] added to the upload list",
      "- Processing file #1/1",
      "- Uploading bundles to the store by group of 10",
      `ℹ [starkvind_air_purifier] uploaded successfully at ${storeUrl}/v1/bundles/${id}/download`,
      "✔ All bundles uploaded successfully",
      "✔ Bundler finished",
    ]);
    expect(output.stdout).toEqual([]);
  });

  it("uploads with the requested bundle status", async () => {
    const { secret, run, requests } = await setup();

    await run(
      "--upload",
      "--store-url",
      storeUrl,
      "--store-token",
      secret,
      "--store-bundle-status",
      "beta",
    );

    expect(requests.map((url) => [url.pathname, url.searchParams.get("state")])).toEqual([
      ["/v1/bundles", "beta"],
    ]);
  });

  it("reports a bundle the store refuses and counts it as failed", async () => {
    const { secret, run, lines, output } = await setup();
    await run("--upload", "--store-url", storeUrl, "--store-token", secret);
    output.stderr.splice(0);

    await run("--upload", "--store-url", storeUrl, "--store-token", secret);

    expect(lines()).toEqual([
      "- Starting Bundler",
      "- Loading 1 files from disk",
      "- Pre-validating source files",
      "ℹ [<dir>/ikea/starkvind_air_purifier.json] added to the upload list",
      "- Processing file #1/1",
      "- Uploading bundles to the store by group of 10",
      "✖ 1 bundles failed to upload",
      "✔ Bundler finished",
    ]);
    expect(output.stdout).toEqual([
      "[starkvind_air_purifier] failed to upload : A bundle with the same hash already exists.",
    ]);
    expect(process.exitCode).toBeUndefined();
  });

  it("reports a rejected upload request with the ApiError", async () => {
    const { run, lines, output, bundleIds } = await setup();

    await run("--upload", "--store-url", storeUrl, "--store-token", "wrong-token");

    expect(lines()).toContain("✖ Failed to upload bundles");
    expect(lines()).toContain("✖ 1 bundles failed to upload");
    expect(output.errors).toHaveLength(1);
    expect(output.errors[0]).toMatchObject({ name: "ApiError", kind: "store", status: 401 });
    expect(bundleIds()).toEqual([]);
  });

  it("uploads without a token when none is known, and reports the store's 401", async () => {
    const { run, lines, output, bundleIds, authorizations } = await setup();

    await run("--upload", "--store-url", storeUrl);

    expect(authorizations).toEqual([null]);
    expect(lines()).toContain("✖ Failed to upload bundles");
    expect(output.errors[0]).toMatchObject({ name: "ApiError", status: 401 });
    expect(bundleIds()).toEqual([]);
  });

  it("finds the token in DDF_STORE_TOKEN", async () => {
    const { secret, runWith, bundleIds, authorizations } = await setup();

    await runWith({ env: { DDF_STORE_URL: storeUrl, DDF_STORE_TOKEN: secret } }, "--upload");

    expect(bundleIds()).toHaveLength(1);
    expect(authorizations).toEqual([`Bearer ${secret}`]);
  });
});

describe("bundle --output <path>", { timeout: 30_000 }, () => {
  it("still writes the bundle to a directory next to the global --output <human|json>", async () => {
    const { directory, output } = await setup();
    output.restore();
    const out = await mkdtemp(join(tmpdir(), "ddf-cli-bundle-out-"));
    cleanups.push(() => rm(out, { recursive: true, force: true }));
    const ddf = join(directory, "ikea/starkvind_air_purifier.json");

    for (const flag of ["-o", "--output"]) {
      const result = await runCli([
        "--output",
        "json",
        "bundle",
        ddf,
        flag,
        out,
        "--file-modified-method",
        "mtime",
      ]);
      expect([result.code, result.stderr], flag).toEqual([0, ""]);
    }

    expect((await readdir(out)).filter((name) => name.endsWith(".ddb"))).toHaveLength(1);
  });
});
