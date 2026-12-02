import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import * as schema from "../../../apps/store/src/db/schema.js";
import { createStoreWithAuthor, runCli, storeUrl, type CliRunOptions } from "./support.js";

const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup(files: Record<string, unknown>) {
  const author = createStoreWithAuthor();
  cleanups.push(() => author.store.client.close());
  const directory = await mkdtemp(join(tmpdir(), "ddf-cli-bulk-uuid-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(
      join(directory, name),
      typeof content === "string" ? content : JSON.stringify(content, null, 2),
    );
  }

  const run = (args: string[], options: CliRunOptions = {}) =>
    runCli(["bulk", "uuid", directory, ...args], { fetch: author.fetch, ...options });
  const read = async (name: string) =>
    JSON.parse(await readFile(join(directory, name), "utf8")) as { uuid?: string };
  const reservedUuids = () =>
    author.store.database
      .select()
      .from(schema.ddfUuids)
      .all()
      .map(({ id }) => id);
  const file = (name: string) => join(directory, name);

  return { ...author, directory, run, read, reservedUuids, file };
}

const ddf = (extra: Record<string, unknown> = {}) => ({
  schema: "devcap1.schema.json",
  manufacturername: "Vendor",
  ...extra,
});
const EXISTING = "11beee69-0025-48cd-be1c-1355301c61a1";

describe("bulk uuid", () => {
  it("writes store-generated UUIDs into the DDFs that lack one, and lists them as JSON", async () => {
    const { secret, run, read, reservedUuids, file } = await setup({
      "first.json": ddf(),
      "second.json": ddf(),
      "existing.json": ddf({ uuid: EXISTING }),
      "constants.json": { schema: "constants1.schema.json" },
    });

    const result = await run(["--store-url", storeUrl, "--store-token", secret, "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    const written = [(await read("first.json")).uuid, (await read("second.json")).uuid];
    expect(new Set(written).size).toBe(2);
    expect(reservedUuids()).toEqual(expect.arrayContaining(written));
    expect((await read("existing.json")).uuid).toBe(EXISTING);
    expect(result.json()).toEqual({
      updated: [
        { file: file("first.json"), uuid: written[0] },
        { file: file("second.json"), uuid: written[1] },
      ],
      skipped: [
        { file: file("constants.json"), reason: "not_a_ddf" },
        { file: file("existing.json"), reason: "has_uuid" },
      ],
      invalid: [],
    });
  });

  it("prints one line per updated file on stdout and the skipped files on stderr", async () => {
    const { secret, run, read, file } = await setup({
      "first.json": ddf(),
      "existing.json": ddf({ uuid: EXISTING }),
    });

    const result = await run(["--store-url", storeUrl, "--store-token", secret]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${file("first.json")}: ${(await read("first.json")).uuid}\n`);
    expect(result.stderr).toBe(`Skipped ${file("existing.json")}: it already has a UUID\n`);
  });

  it("exits 6 when some files are invalid JSON and the others are updated", async () => {
    const { secret, run, read, file } = await setup({
      "first.json": ddf(),
      "broken.json": "{ not json",
    });

    const result = await run(["--store-url", storeUrl, "--store-token", secret, "--json"]);

    expect(result.code).toBe(6);
    expect((await read("first.json")).uuid).toBeDefined();
    expect(result.json()).toMatchObject({
      invalid: [{ file: file("broken.json"), message: expect.any(String) }],
    });
    expect(result.error().error).toMatchObject({ kind: "validation", code: "uuid_partial" });
  });

  it("exits 1 when every file to edit is invalid, without calling the store", async () => {
    const { run, requests } = await setup({ "broken.json": "{ not json" });

    const result = await run(["--store-url", storeUrl, "--json"]);

    expect(result.code).toBe(1);
    expect(result.error().error).toMatchObject({ kind: "validation", code: "invalid_files" });
    expect(requests).toEqual([]);
  });

  it("exits 0 without calling the store when every DDF already has a UUID", async () => {
    const { run, requests } = await setup({ "existing.json": ddf({ uuid: EXISTING }) });

    const result = await run(["--store-url", storeUrl]);

    expect(result.code).toBe(0);
    expect(result.stderr).toContain("No files to edit.");
    expect(requests).toEqual([]);
  });

  it("exits 2 for a missing path or more than 100 files to edit", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 101 }, (_, index) => [`ddf-${index}.json`, ddf()]),
    );
    const { run, requests, directory } = await setup(many);

    const tooMany = await run(["--store-url", storeUrl, "--json"]);
    const missing = await runCli(["bulk", "uuid", join(directory, "missing"), "--json"]);

    expect([tooMany.code, tooMany.stdout]).toEqual([2, ""]);
    expect(tooMany.error().error).toMatchObject({ kind: "usage", code: "too_many_files" });
    expect([missing.code, missing.stdout]).toEqual([2, ""]);
    expect(missing.error().error).toMatchObject({ kind: "usage", code: "path_not_found" });
    expect(requests).toEqual([]);
  });

  it("calls the store without a token when none is known, and exits 3 on its 401", async () => {
    const { run, read, authorizations } = await setup({ "first.json": ddf() });

    const result = await run(["--store-url", storeUrl, "--json"]);

    expect(authorizations).toEqual([null]);
    expect(result.code).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.error().error).toMatchObject({
      kind: "store",
      hint: expect.stringContaining("auth login --store"),
    });
    expect((await read("first.json")).uuid).toBeUndefined();
  });

  it("exits 5 when the store cannot be reached", async () => {
    const { run, read } = await setup({ "first.json": ddf() });

    const result = await run(["--store-url", storeUrl, "--json"], {
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });

    expect(result.code).toBe(5);
    expect(result.error().error).toMatchObject({
      kind: "network",
      hint: expect.stringContaining("--store-url"),
    });
    expect((await read("first.json")).uuid).toBeUndefined();
  });

  it("finds the token in DDF_STORE_TOKEN", async () => {
    const { secret, run, read, authorizations } = await setup({ "first.json": ddf() });

    const result = await run([], { env: { DDF_STORE_URL: storeUrl, DDF_STORE_TOKEN: secret } });

    expect(result.code, result.stderr).toBe(0);
    expect((await read("first.json")).uuid).toBeDefined();
    expect(authorizations).toEqual([`Bearer ${secret}`]);
  });

  it("finds the token in the saved store account, and prefers --store-token", async () => {
    const { secret, fetch, run, read, authorizations, requests } = await setup({
      "first.json": ddf(),
    });
    const login = await runCli(["auth", "login", "--store", "--token-stdin", "--url", storeUrl], {
      fetch,
      stdin: secret,
    });
    const env = { DDF_TOOLS_CONFIG_DIR: login.configDir };
    authorizations.splice(0);

    // --store-token keeps its behaviour: the saved accounts are not consulted, not even their URL.
    const flagged = await run(["--store-token", "wrong-token"], { env });
    expect(flagged.code).toBe(3);
    expect(requests.at(-1)?.host).toBe("ddf.cryonet.io");
    const saved = await run([], { env });

    expect(saved.code, saved.stderr).toBe(0);
    expect(authorizations).toEqual(["Bearer wrong-token", `Bearer ${secret}`]);
    expect((await read("first.json")).uuid).toBeDefined();
  });
});
