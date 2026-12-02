import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { decode, encode } from "../../bundler/index.js";
import { createStoreWithAuthor, runCli, storeUrl } from "./support.js";

const fixture = resolve(import.meta.dirname, "../../bundler/test/ddb/starkvind_air_purifier.ddb");
const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/**
 * An unsigned copy of the fixture, made distinct by `variant`: the store signs
 * it for the uploader, and each variant gets its own hash.
 */
async function bundleVariant(variant: number): Promise<Buffer> {
  const bundle = await decode(new Blob([await readFile(fixture)]));
  bundle.data.signatures = [];
  bundle.data.files[0]!.last_modified = new Date(Date.UTC(2030, 0, 1 + variant));
  bundle.generateDESC();
  return Buffer.from(await encode(bundle).arrayBuffer());
}

/** An in-memory store, its author's token in DDF_STORE_TOKEN, and a working directory. */
async function setup() {
  const author = createStoreWithAuthor();
  cleanups.push(() => author.store.client.close());
  const cwd = await mkdtemp(join(tmpdir(), "ddf-cli-store-upload-"));
  cleanups.push(() => rm(cwd, { recursive: true, force: true }));
  const env = { DDF_STORE_URL: storeUrl, DDF_STORE_TOKEN: author.secret };
  const cli = (args: string[], options: Parameters<typeof runCli>[1] = {}) =>
    runCli(["store", "bundle", "upload", ...args], {
      fetch: author.fetch,
      cwd,
      ...options,
      env: { ...env, ...options.env },
    });
  /** Writes `files` (relative path → variant) under the working directory. */
  async function write(files: Record<string, number>) {
    for (const [file, variant] of Object.entries(files)) {
      await mkdir(join(cwd, file, ".."), { recursive: true });
      await writeFile(join(cwd, file), await bundleVariant(variant));
    }
  }
  const bundleIds = () =>
    (author.store.client.prepare("SELECT id FROM bundles").all() as Array<{ id: string }>).map(
      ({ id }) => id,
    );
  const uploads = () => author.requests.filter((url) => url.pathname === "/v1/bundles");
  return { ...author, cli, write, cwd, bundleIds, uploads };
}

type Results = {
  results: Array<
    | { file: string; success: true; id: string; url: string }
    | { file: string; success: false; error: { code: string; message: string } }
  >;
};

describe("store bundle upload", { timeout: 30_000 }, () => {
  it("publishes files and every .ddb of a directory, recursively and sorted, as alpha", async () => {
    const { cli, write, bundleIds, uploads } = await setup();
    await write({ "a.ddb": 1, "dir/z.ddb": 2, "dir/sub/b.ddb": 3, "dir/notes.txt": 4 });

    const result = await cli(["a.ddb", "dir/", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    const { results } = result.json() as Results;
    expect(results.map(({ file }) => file)).toEqual(["a.ddb", "dir/sub/b.ddb", "dir/z.ddb"]);
    expect(results.every((entry) => entry.success)).toBe(true);
    expect(bundleIds().sort()).toEqual(
      results.map((entry) => (entry.success ? entry.id : "")).sort(),
    );
    for (const entry of results) {
      expect(entry).toEqual({
        file: entry.file,
        success: true,
        id: expect.any(String),
        url: `${storeUrl}/v1/bundles/${entry.success ? entry.id : ""}/download`,
      });
    }
    expect(uploads().map((url) => url.searchParams.get("state"))).toEqual(["alpha"]);
  });

  it("publishes at the --state given", async () => {
    const { cli, write, uploads, store } = await setup();
    store.client.prepare("UPDATE users SET is_contributor = 1 WHERE id = 'cli-author'").run();
    await write({ "a.ddb": 1 });

    const result = await cli(["a.ddb", "--state", "beta", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(uploads().map((url) => url.searchParams.get("state"))).toEqual(["beta"]);
  });

  it("refuses a --state outside alpha, beta and stable before sending anything", async () => {
    const { cli, write, uploads } = await setup();
    await write({ "a.ddb": 1 });

    const result = await cli(["a.ddb", "--state", "gold", "--json"]);

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({ kind: "usage" });
    expect(uploads()).toEqual([]);
  });

  it("writes one line per file in human output, failures on stderr", async () => {
    const { cli, write } = await setup();
    await write({ "a.ddb": 1, "b.ddb": 2 });
    await cli(["b.ddb"]);

    const result = await cli(["a.ddb", "b.ddb"]);

    expect(result.code).toBe(6);
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      new RegExp(`^a\\.ddb uploaded \\(alpha\\): ${storeUrl}/v1/bundles/\\w+/download$`),
    );
    expect(result.stderr).toContain(
      "b.ddb failed: bundle_hash_already_exists - A bundle with the same hash already exists.",
    );
    expect(result.stderr).toContain("Error: 1 of 2 bundles not uploaded.");
  });

  it("reports each refused file in results and goes on with the others (exit 6)", async () => {
    const { cli, write, bundleIds } = await setup();
    await write({ "a.ddb": 1, "b.ddb": 2, "c.ddb": 3 });
    await cli(["b.ddb"]);

    const result = await cli(["a.ddb", "b.ddb", "c.ddb", "--json"]);

    expect(result.code).toBe(6);
    const { results } = result.json() as Results;
    expect(results.map((entry) => [entry.file, entry.success])).toEqual([
      ["a.ddb", true],
      ["b.ddb", false],
      ["c.ddb", true],
    ]);
    expect(results[1]).toEqual({
      file: "b.ddb",
      success: false,
      error: {
        code: "bundle_hash_already_exists",
        message: "A bundle with the same hash already exists.",
      },
    });
    expect(bundleIds()).toHaveLength(3);
    expect(result.error().error).toEqual({
      kind: "store",
      code: "upload_partial",
      message: "1 of 3 bundles not uploaded.",
      hint: expect.stringContaining("results"),
    });
  });

  it("exits 1 when every file fails", async () => {
    const { cli, write } = await setup();
    await write({ "a.ddb": 1 });
    await cli(["a.ddb"]);

    const result = await cli(["a.ddb", "--json"]);

    expect(result.code).toBe(1);
    expect((result.json() as Results).results).toMatchObject([
      { file: "a.ddb", success: false, error: { code: "bundle_hash_already_exists" } },
    ]);
    expect(result.error().error).toMatchObject({ kind: "store", code: "upload_failed" });
  });

  it("gives code 3 and the auth login hint when the store refuses the token", async () => {
    const { cli, write, bundleIds } = await setup();
    await write({ "a.ddb": 1 });

    const result = await cli(["a.ddb", "--json"], { env: { DDF_STORE_TOKEN: "wrong" } });

    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.error().error).toMatchObject({ kind: "store", code: "invalid_api_token" });
    expect(result.error().error.hint).toContain("ddf-tools auth login --store");
    expect(bundleIds()).toEqual([]);
  });

  it("calls the store anonymously when no token is known", async () => {
    const { cli, write, authorizations } = await setup();
    await write({ "a.ddb": 1 });

    const result = await cli(["a.ddb", "--json"], { env: { DDF_STORE_TOKEN: undefined } });

    expect(authorizations).toEqual([null]);
    expect(result.code).toBe(3);
  });

  it("gives code 5 when the store cannot be reached", async () => {
    const { cli, write } = await setup();
    await write({ "a.ddb": 1 });

    const result = await cli(["a.ddb", "--json"], {
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });

    expect(result.code).toBe(5);
    expect(result.error().error).toMatchObject({ kind: "network" });
  });

  it("takes the store from -s at any level, and its saved account", async () => {
    const { write, fetch, secret, cwd, authorizations } = await setup();
    await write({ "a.ddb": 1 });
    const config = await mkdtemp(join(tmpdir(), "ddf-cli-store-upload-config-"));
    cleanups.push(() => rm(config, { recursive: true, force: true }));
    await writeFile(
      join(config, "config.json"),
      JSON.stringify({ version: 1, store: { accounts: { [storeUrl]: { token: secret } } } }),
    );

    const result = await runCli(["store", "-s", storeUrl, "bundle", "upload", "a.ddb", "--json"], {
      fetch,
      cwd,
      env: { DDF_TOOLS_CONFIG_DIR: config },
    });

    expect(result.code, result.stderr).toBe(0);
    expect(authorizations).toEqual([`Bearer ${secret}`]);
  });

  it("has no --store-token", async () => {
    const { cli, write, uploads } = await setup();
    await write({ "a.ddb": 1 });

    const result = await cli(["a.ddb", "--store-token", "t", "--json"]);

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({ kind: "usage", code: "commander.unknownOption" });
    expect(uploads()).toEqual([]);
  });

  it("is refused in read-only mode before anything is read or sent", async () => {
    const { cli, uploads } = await setup();

    for (const [args, env] of [
      [["missing.ddb", "--read-only", "--json"], {}],
      [["missing.ddb", "--json"], { DDF_READ_ONLY: "1" }],
    ] as const) {
      const result = await cli([...args], { env });

      expect(result.code).toBe(2);
      expect(result.error().error).toMatchObject({ kind: "policy", code: "read_only" });
    }
    expect(uploads()).toEqual([]);
  });

  it("refuses a missing path, or paths without any bundle, before sending anything", async () => {
    const { cli, write, cwd, uploads } = await setup();
    await write({ "a.ddb": 1 });
    await mkdir(join(cwd, "empty"));

    const missing = await cli(["a.ddb", "missing.ddb", "--json"]);
    const empty = await cli(["empty", "--json"]);

    expect(missing.code).toBe(2);
    expect(missing.error().error).toMatchObject({ kind: "usage", code: "path_not_found" });
    expect(missing.error().error.message).toContain("missing.ddb");
    expect(empty.code).toBe(2);
    expect(empty.error().error).toMatchObject({ kind: "usage", code: "no_bundles" });
    expect(uploads()).toEqual([]);
  });

  it("is listed in store bundle --help --json with its description", async () => {
    const result = await runCli(["store", "bundle", "--help", "--json"]);
    const upload = await runCli(["store", "bundle", "upload", "--help", "--json"]);

    const { commands } = result.json() as {
      commands: Array<{ name: string; description: string }>;
    };
    expect(commands.map(({ name }) => name)).toContain("upload");
    expect(commands.find(({ name }) => name === "upload")?.description).toMatch(/\.ddb/);
    expect(upload.json()).toMatchObject({
      command: "ddf-tools store bundle upload",
      destructive: false,
      arguments: [{ name: "paths", required: true, variadic: true }],
      options: expect.arrayContaining([
        expect.objectContaining({ name: "--state", choices: ["alpha", "beta", "stable"] }),
        expect.objectContaining({ name: "--store-url", short: "-s" }),
        expect.objectContaining({ name: "--read-only" }),
      ]),
    });
    expect(JSON.stringify(upload.json())).not.toContain("--store-token");
  });
});
