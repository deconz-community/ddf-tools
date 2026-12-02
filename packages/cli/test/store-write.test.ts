import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createStoreWithAuthor, runCli, storeUrl } from "./support.js";

const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const masked = "********";

/** An in-memory store whose author's token comes from DDF_STORE_TOKEN. */
function setup() {
  const author = createStoreWithAuthor();
  cleanups.push(() => author.store.client.close());
  const env = { DDF_STORE_URL: storeUrl, DDF_STORE_TOKEN: author.secret };
  const cli = (args: string[], options: Parameters<typeof runCli>[1] = {}) =>
    runCli(args, { fetch: author.fetch, ...options, env: { ...env, ...options.env } });
  const contributor = () =>
    author.store.client
      .prepare("UPDATE users SET is_contributor = 1 WHERE id = 'cli-author'")
      .run();
  return { ...author, cli, contributor };
}

describe("store group, authenticated commands", () => {
  it("generates no store bundle upload command", async () => {
    const { cli } = setup();

    const bundle = (await cli(["store", "bundle", "--help", "--json"])).json() as {
      commands: Array<{ name: string }>;
    };
    const result = await cli(["store", "bundle", "upload", "x.ddb", "--json"]);

    expect(bundle.commands.map(({ name }) => name).sort()).toEqual([
      "deprecate",
      "download",
      "get",
      "search",
      "sign",
      "versions",
    ]);
    expect(result.code).toBe(2);
  });

  it("gives code 3 and the auth login hint on a 401", async () => {
    const { cli } = setup();

    const result = await cli(["store", "account", "get", "--json"], {
      env: { DDF_STORE_TOKEN: undefined },
    });

    expect(result.code).toBe(3);
    expect(result.error().error).toMatchObject({ kind: "store", code: "unauthenticated" });
    expect(result.error().error.hint).toContain("ddf-tools auth login --store");
  });

  it("masks the private key in human and JSON output unless --show-secrets", async () => {
    const { cli, privateKey } = setup();

    const json = await cli(["store", "account", "get", "--json"]);
    const human = await cli(["store", "account", "get"]);
    const shown = await cli(["store", "account", "get", "--json", "--show-secrets"]);
    const api = await cli(["store", "api", "account.get"]);
    const apiShown = await cli(["store", "api", "GET", "/v1/me", "--show-secrets"]);

    expect(json.code, json.stderr).toBe(0);
    expect(json.json()).toMatchObject({ username: "cli-author", private_key: masked });
    expect(human.stdout).toMatch(/private_key\s+\*{8}/);
    for (const result of [json, human, api]) expect(result.stdout).not.toContain(privateKey);
    expect(shown.json()).toMatchObject({ private_key: privateKey });
    expect(api.json()).toMatchObject({ private_key: masked });
    expect(apiShown.json()).toMatchObject({ private_key: privateKey });
  });

  it("reads the private key only from stdin", async () => {
    const { cli, store } = setup();
    const key = "ab".repeat(32);

    const help = (await cli(["store", "account", "update", "--help", "--json"])).json() as {
      options: Array<{ name: string }>;
    };
    const updated = await cli(
      ["store", "account", "update", "--private-key-stdin", "--username", "renamed", "--json"],
      { stdin: `${key}\n` },
    );
    const inline = await cli([
      "store",
      "account",
      "update",
      "--body",
      JSON.stringify({ private_key: key }),
      "--json",
    ]);
    const bodyFile = join(await mkdtemp(join(tmpdir(), "ddf-cli-body-")), "body.json");
    cleanups.push(() => rm(bodyFile, { force: true }));
    await writeFile(bodyFile, JSON.stringify({ private_key: key }));
    const fromFile = await cli(["store", "account", "update", "--body", `@${bodyFile}`, "--json"]);
    const fromStdin = await cli(["store", "account", "update", "--body", "-", "--json"], {
      stdin: JSON.stringify({ private_key: key }),
    });
    const param = await cli([
      "store",
      "api",
      "account.update",
      "--param",
      `private_key=${key}`,
      "--json",
    ]);

    const names = help.options.map(({ name }) => name);
    expect(names).toContain("--private-key-stdin");
    expect(names).not.toContain("--private-key");
    expect(updated.code, updated.stderr).toBe(0);
    expect(updated.json()).toMatchObject({ username: "renamed", private_key: masked });
    expect(
      store.client.prepare("SELECT private_key FROM users WHERE id = 'cli-author'").get(),
    ).toEqual({ private_key: key });
    for (const result of [inline, fromFile, fromStdin, param]) {
      expect(result.code).toBe(2);
      expect(result.error().error).toMatchObject({ kind: "usage", code: "secret_in_argument" });
      expect(result.error().error.hint).toContain("--private-key-stdin");
    }
  });

  it("signs a bundle and generates UUIDs with the token", async () => {
    const { cli, seedSignableBundle, contributor } = setup();
    contributor();
    const id = await seedSignableBundle();

    const signed = await cli(["store", "bundle", "sign", id, "--state", "beta", "--json"]);
    const uuids = await cli(["store", "uuid", "generate", "--count", "3", "--json"]);

    expect(signed.code, signed.stderr).toBe(0);
    expect(signed.json()).toMatchObject({ success: true, state: "beta" });
    expect(uuids.code, uuids.stderr).toBe(0);
    expect((uuids.json() as { uuids: string[] }).uuids).toHaveLength(3);
  });

  it("refuses every write in read-only mode, uuid generate included", async () => {
    const { cli, requests } = setup();
    const before = requests.length;

    for (const args of [
      ["store", "bundle", "sign", "x", "--state", "alpha"],
      ["store", "bundle", "deprecate", "x", "--message", "Replaced by a newer DDF.", "--yes"],
      ["store", "account", "update", "--username", "x"],
      ["store", "uuid", "generate", "--count", "1"],
    ]) {
      const result = await cli([...args, "--read-only", "--json"]);
      expect(result.code, args.join(" ")).toBe(2);
      expect(result.error().error).toMatchObject({ kind: "policy", code: "read_only" });
    }
    expect(requests.length).toBe(before);
  });
});

describe("store bundle deprecate (destructive)", () => {
  const deprecate = (id: string) => [
    "store",
    "bundle",
    "deprecate",
    id,
    "--message",
    "Replaced by a newer DDF.",
  ];

  it("asks for confirmation in a terminal", async () => {
    const { cli, store, contributor, seedSignableBundle } = setup();
    contributor();
    const id = await seedSignableBundle();

    const declined = await cli(deprecate(id), { tty: true, answers: ["n"] });
    const deprecation = () =>
      store.client.prepare("SELECT deprecation_message FROM bundles WHERE id = ?").get(id);
    expect(deprecation()).toEqual({ deprecation_message: null });
    const accepted = await cli([...deprecate(id), "--json"], { tty: true, answers: ["y"] });

    expect(declined.code).toBe(2);
    expect(declined.prompts[0]!.message).toContain("deprecate");
    expect(accepted.code, accepted.stderr).toBe(0);
    expect(accepted.json()).toMatchObject({ deprecation_message: "Replaced by a newer DDF." });
  });

  it("fails without a terminal unless --yes", async () => {
    const { cli, contributor, requests, seedSignableBundle } = setup();
    contributor();
    const id = await seedSignableBundle();
    const before = requests.length;

    const refused = await cli([...deprecate(id), "--json"]);
    expect(refused.code).toBe(2);
    expect(refused.error().error).toMatchObject({ kind: "usage", code: "confirmation_required" });
    expect(refused.error().error.hint).toContain("--yes");
    expect(requests.length).toBe(before);

    const confirmed = await cli([...deprecate(id), "--yes", "--json"]);
    expect(confirmed.code, confirmed.stderr).toBe(0);
  });

  it("shows destructive: true in the catalogue", async () => {
    const { cli } = setup();

    const entry = (await cli(["store", "bundle", "deprecate", "--help", "--json"])).json() as {
      destructive: boolean;
      options: Array<{ name: string }>;
    };

    expect(entry.destructive).toBe(true);
    expect(entry.options.map(({ name }) => name)).toContain("--yes");
  });
});

describe("store bundle download", () => {
  async function directory() {
    const path = await mkdtemp(join(tmpdir(), "ddf-cli-download-"));
    cleanups.push(() => rm(path, { recursive: true, force: true }));
    return path;
  }

  it("saves the file under the store's name in the working directory", async () => {
    const { cli, store } = setup();
    const content = Buffer.from([0, 1, 2, 255]);
    store.seedBundle({ id: "abcdef0123456789", product: "Starkvind", content });
    const cwd = await directory();

    const result = await cli(["store", "bundle", "download", "abcdef0123456789", "--json"], {
      cwd,
    });

    expect(result.code, result.stderr).toBe(0);
    const path = join(cwd, "starkvind-0123456789.ddb");
    expect(result.json()).toEqual({ path, bytes: 4 });
    expect((await readFile(path)).equals(content)).toBe(true);
  });

  it("falls back to <id>.ddb when the store names no file", async () => {
    const cwd = await directory();
    const fetch = (async () => new Response(new Uint8Array([9, 9]))) as typeof globalThis.fetch;

    const result = await runCli(["store", "bundle", "download", "some-id", "-s", storeUrl], {
      fetch,
      cwd,
    });

    expect(result.code, result.stderr).toBe(0);
    expect((await readFile(join(cwd, "some-id.ddb"))).length).toBe(2);
    expect(result.stdout).toContain(join(cwd, "some-id.ddb"));
  });

  it("writes to --out-file, or to stdout with -, but never raw bytes to a terminal", async () => {
    const { cli, store } = setup();
    const content = Buffer.from([0, 1, 2, 255]);
    store.seedBundle({ id: "b", content });
    const cwd = await directory();

    const toFile = await cli(["store", "bundle", "download", "b", "--out-file", "out/x.ddb"], {
      cwd,
    });
    const toStdout = await cli(["store", "bundle", "download", "b", "--out-file", "-"]);
    const toTerminal = await cli(
      ["store", "bundle", "download", "b", "--out-file", "-", "--json"],
      {
        tty: true,
      },
    );
    const terminalDefault = await cli(["store", "bundle", "download", "b"], { tty: true, cwd });

    expect(toFile.code, toFile.stderr).toBe(0);
    expect((await readFile(join(cwd, "out/x.ddb"))).equals(content)).toBe(true);
    expect(toStdout.code).toBe(0);
    expect(toStdout.stdoutBytes.equals(content)).toBe(true);
    expect(toTerminal.code).toBe(2);
    expect(toTerminal.error().error).toMatchObject({ code: "binary_to_terminal" });
    expect(terminalDefault.code).toBe(0);
  });
});
