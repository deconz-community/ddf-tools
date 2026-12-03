import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createStoreWithAuthor, runCli, storeUrl, type CliRunOptions } from "./support.js";

const devices = resolve(import.meta.dirname, "../../vscode-extension/sample-data/devices");
const cleanups: Array<() => unknown> = [];
const ESC = String.fromCharCode(27);

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function temporaryDirectory(prefix: string) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function setup() {
  const author = createStoreWithAuthor();
  cleanups.push(() => author.store.client.close());
  const directory = await temporaryDirectory("ddf-cli-bundle-");
  await cp(devices, directory, { recursive: true });
  const ddf = join(directory, "ikea/starkvind_air_purifier.json");

  /** `bundle <ddf> …` signed by the author, with mtime dates (no git). */
  const run = (args: string[], options: CliRunOptions = {}, input = ddf) =>
    runCli(
      [
        "bundle",
        input,
        "--file-modified-method",
        "mtime",
        "--private-key",
        author.privateKey,
        ...args,
      ],
      { fetch: author.fetch, ...options },
    );
  const upload = (args: string[] = [], options: CliRunOptions = {}, input = ddf) =>
    run(
      ["--upload", "--store-url", storeUrl, ...args],
      { ...options, env: { DDF_STORE_TOKEN: author.secret, ...options.env } },
      input,
    );
  const bundleIds = () =>
    (author.store.client.prepare("SELECT id FROM bundles").all() as Array<{ id: string }>).map(
      ({ id }) => id,
    );

  return { ...author, directory, ddf, run, upload, bundleIds };
}

interface BundleJson {
  bundles: Array<{ source: string; name: string; hash: string; validation: string; path?: string }>;
  results?: Array<Record<string, unknown>>;
}

// Each test builds and validates a real bundle, which is slow when the whole suite runs.
describe("bundle --upload", { timeout: 30_000 }, () => {
  it("uploads the bundle and gives its download URL as JSON", async () => {
    const { upload, bundleIds, ddf } = await setup();

    const result = await upload(["--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    const [id] = bundleIds();
    expect(result.json()).toEqual({
      bundles: [
        {
          source: ddf,
          name: "starkvind_air_purifier",
          hash: id,
          validation: expect.stringMatching(/^(success|error)$/),
        },
      ],
      results: [{ file: ddf, success: true, id, url: `${storeUrl}/v1/bundles/${id}/download` }],
    });
  });

  it("prints the download URL on stdout and the progress on stderr, without colors", async () => {
    const { upload, bundleIds, ddf } = await setup();

    const result = await upload();

    expect(result.code, result.stderr).toBe(0);
    const [id] = bundleIds();
    expect(result.stdout).toBe(`${ddf} uploaded (alpha): ${storeUrl}/v1/bundles/${id}/download\n`);
    expect(result.stderr).toContain("Bundled 1 file");
    expect(result.stdout + result.stderr).not.toContain(ESC);
  });

  it("uploads at the requested --state", async () => {
    const { upload, requests } = await setup();

    await upload(["--state", "beta"]);

    // The author is no contributor: the store refuses beta, but the request asked for it.
    expect(requests.map((url) => [url.pathname, url.searchParams.get("state")])).toEqual([
      ["/v1/bundles", "beta"],
    ]);
  });

  it("exits 1 when the store refuses every bundle", async () => {
    const { upload, ddf } = await setup();
    await upload();

    const result = await upload(["--json"]);

    expect(result.code).toBe(1);
    expect((result.json() as BundleJson).results).toEqual([
      {
        file: ddf,
        success: false,
        error: { code: "bundle_hash_already_exists", message: expect.any(String) },
      },
    ]);
    expect(result.error().error).toMatchObject({ kind: "store", code: "upload_failed" });
  });

  it("exits 6 when only some bundles are uploaded", async () => {
    const { upload, directory, ddf } = await setup();
    await upload();
    const original = JSON.parse(await readFile(ddf, "utf8")) as Record<string, unknown>;
    await writeFile(
      join(directory, "ikea/starkvind_copy.json"),
      JSON.stringify({ ...original, product: "Another product" }, null, 2),
    );

    const result = await upload(["--json"], {}, join(directory, "ikea"));

    expect(result.code).toBe(6);
    expect((result.json() as BundleJson).results?.map((entry) => entry.success)).toEqual([
      false,
      true,
    ]);
    expect(result.error().error).toMatchObject({ kind: "store", code: "upload_partial" });
  });

  it("exits 3 with the auth login hint when the store rejects the token", async () => {
    const { upload, bundleIds } = await setup();

    const result = await upload(["--json"], { env: { DDF_STORE_TOKEN: "wrong-token" } });

    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
    expect(result.error().error).toMatchObject({
      kind: "store",
      hint: expect.stringContaining("auth login --store"),
    });
    expect(bundleIds()).toEqual([]);
  });

  it("uploads without a token when none is known, and exits 3 on the store's 401", async () => {
    const { run, bundleIds, authorizations } = await setup();

    const result = await run(["--upload", "--store-url", storeUrl]);

    expect(authorizations).toEqual([null]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("auth login --store");
    expect(bundleIds()).toEqual([]);
  });

  it("exits 5 when the store cannot be reached", async () => {
    const { upload } = await setup();

    const result = await upload(["--json"], {
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });

    expect(result.code).toBe(5);
    expect(result.stdout).toBe("");
    expect(result.error().error).toMatchObject({ kind: "network" });
  });

  it("finds the token in DDF_STORE_TOKEN", async () => {
    const { secret, run, bundleIds, authorizations } = await setup();

    const result = await run(["--upload"], {
      env: { DDF_STORE_URL: storeUrl, DDF_STORE_TOKEN: secret },
    });

    expect(result.code, result.stderr).toBe(0);
    expect(bundleIds()).toHaveLength(1);
    expect(authorizations).toEqual([`Bearer ${secret}`]);
  });

  it("finds the store and the token in the saved store account", async () => {
    const { secret, fetch, run, bundleIds, authorizations } = await setup();
    const login = await runCli(["auth", "login", "--store", "--token-stdin", "--url", storeUrl], {
      fetch,
      stdin: secret,
    });
    authorizations.splice(0);

    const result = await run(["--upload"], { env: { DDF_TOOLS_CONFIG_DIR: login.configDir } });

    expect(result.code, result.stderr).toBe(0);
    expect(bundleIds()).toHaveLength(1);
    expect(authorizations).toEqual([`Bearer ${secret}`]);
  });
});

describe("bundle usage errors", { timeout: 30_000 }, () => {
  it("exits 2 before building anything", async () => {
    const { run, directory, requests } = await setup();
    const cases: Array<[string[], string, string | undefined]> = [
      [[], "missing_target", undefined],
      [["-o", join(directory, "missing")], "path_not_found", undefined],
      [["--upload", "--state", "gamma"], "invalid_state", undefined],
      [["--upload", "--file-modified-method", "atime"], "invalid_method", undefined],
      [["-o", directory, "-g", join(directory, "missing")], "path_not_found", undefined],
      [["-o", directory], "path_not_found", join(directory, "missing.json")],
    ];

    for (const [args, code, input] of cases) {
      const result = await run([...args, "--json"], {}, input);
      expect([result.code, result.stdout], args.join(" ")).toEqual([2, ""]);
      expect(result.error().error, args.join(" ")).toMatchObject({ kind: "usage", code });
    }
    expect(requests).toEqual([]);
  });
});

describe("bundle -o, --out-dir <path>", { timeout: 30_000 }, () => {
  it("writes the bundle and lists it as JSON", async () => {
    const { run, ddf } = await setup();

    for (const flag of ["-o", "--out-dir"]) {
      const out = await temporaryDirectory("ddf-cli-bundle-out-");
      const result = await run([flag, out, "--json"]);

      expect(result.code, result.stderr).toBe(0);
      const [written] = (await readdir(out)).filter((name) => name.endsWith(".ddb"));
      expect(result.json(), flag).toEqual({
        bundles: [expect.objectContaining({ source: ddf, path: join(out, written!) })],
      });
    }
  });

  it("takes a directory named json for -o, not an output format", async () => {
    const { run } = await setup();
    const parent = await temporaryDirectory("ddf-cli-bundle-cwd-");
    await mkdir(join(parent, "json"));

    const result = await run(["-o", "json"], { cwd: parent });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/written to json\/starkvind_air_purifier-[0-9a-f]{8}\.ddb\n$/);
    expect((await readdir(join(parent, "json"))).length).toBe(1);
  });
});

describe("bundle --output <human|json>", { timeout: 30_000 }, () => {
  it("prints JSON with --output json, --json or the global --output json", async () => {
    const { run, ddf } = await setup();
    const out = await temporaryDirectory("ddf-cli-bundle-out-");

    for (const args of [["--output", "json"], ["--json"], ["--output=json"]]) {
      const result = await run(["-o", out, ...args]);
      expect([result.code, result.stderr], args.join(" ")).toEqual([0, ""]);
      expect(result.json(), args.join(" ")).toMatchObject({ bundles: [{ source: ddf }] });
    }
    const global = await runCli([
      "--output",
      "json",
      "bundle",
      ddf,
      "-o",
      out,
      "--file-modified-method",
      "mtime",
    ]);
    expect([global.code, global.stderr]).toEqual([0, ""]);
    expect(global.json()).toMatchObject({ bundles: [{ source: ddf }] });
  });

  it("lets the flag win over DDF_OUTPUT and DDF_OUTPUT win over human", async () => {
    const { run, ddf } = await setup();
    const out = await temporaryDirectory("ddf-cli-bundle-out-");

    const human = await run(["-o", out, "--output", "human"], { env: { DDF_OUTPUT: "json" } });
    const json = await run(["-o", out], { env: { DDF_OUTPUT: "json" } });

    expect(human.code, human.stderr).toBe(0);
    expect(human.stdout).toMatch(/written to /);
    expect(json.code, json.stderr).toBe(0);
    expect(json.json()).toMatchObject({ bundles: [{ source: ddf }] });
  });

  it("exits 2 when --output is given a directory", async () => {
    const { run, directory } = await setup();

    const result = await run(["--output", directory]);

    expect(result.code).toBe(2);
    expect(await readdir(directory)).not.toContainEqual(expect.stringMatching(/\.ddb$/));
  });
});
