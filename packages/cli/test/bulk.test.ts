import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "@commander-js/extra-typings";
import { afterEach, describe, expect, it } from "vite-plus/test";
import * as schema from "../../../apps/store/src/db/schema.js";
import { bulkCommand, type BulkCommandDependencies } from "../src/bulk.js";
import { openConfigFile } from "../src/core/config.js";
import { captureOutput, createStoreWithAuthor, runCli, storeUrl } from "./support.js";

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
  const output = captureOutput();
  cleanups.push(output.restore);

  async function runWith(dependencies: BulkCommandDependencies, ...args: string[]) {
    const command = new Command();
    bulkCommand(command, { fetch: author.fetch, env: {}, ...dependencies });
    await command.parseAsync(["node", "test", "bulk", "uuid", directory, ...args], {
      from: "node",
    });
  }
  const run = (...args: string[]) => runWith({}, ...args);

  const read = async (name: string) =>
    JSON.parse(await readFile(join(directory, name), "utf8")) as { uuid?: string };
  const reservedUuids = () =>
    author.store.database
      .select()
      .from(schema.ddfUuids)
      .all()
      .map(({ id }) => id);
  /** Output lines, sorted (files are handled concurrently), with the directory replaced by `<dir>`. */
  const lines = (stream: string[]) =>
    stream.map((line) => line.replaceAll(directory, "<dir>")).sort();

  return { ...author, output, run, runWith, read, reservedUuids, lines };
}

const ddf = (extra: Record<string, unknown> = {}) => ({
  schema: "devcap1.schema.json",
  manufacturername: "Vendor",
  ...extra,
});

describe("bulk uuid", () => {
  it("writes store-generated UUIDs into the DDFs that lack one", async () => {
    const { secret, run, read, reservedUuids, output, lines } = await setup({
      "first.json": ddf(),
      "second.json": ddf(),
      "existing.json": ddf({ uuid: "11beee69-0025-48cd-be1c-1355301c61a1" }),
      "constants.json": { schema: "constants1.schema.json" },
      "broken.json": "{ not json",
    });

    await run("--store-url", storeUrl, "--store-token", secret);

    const written = [(await read("first.json")).uuid, (await read("second.json")).uuid];
    expect(new Set(written).size).toBe(2);
    expect(reservedUuids()).toHaveLength(2);
    expect(reservedUuids()).toEqual(expect.arrayContaining(written));
    expect((await read("existing.json")).uuid).toBe("11beee69-0025-48cd-be1c-1355301c61a1");
    expect(lines(output.stdout)).toEqual([
      "2 files updated",
      "Skip file with existing UUID (11beee69-0025-48cd-be1c-1355301c61a1) at <dir>/existing.json",
      "Skip file with invalid schema (constants1.schema.json) at <dir>/constants.json",
    ]);
    expect(lines(output.stderr)).toEqual(["Invalid DDF file at <dir>/broken.json"]);
  });

  it("does not call the store when every DDF already has a UUID", async () => {
    const { secret, run, requests, output } = await setup({
      "existing.json": ddf({ uuid: "11beee69-0025-48cd-be1c-1355301c61a1" }),
    });

    await run("--store-url", storeUrl, "--store-token", secret);

    expect(output.stdout.at(-1)).toBe("No files to edit.");
    expect(requests).toEqual([]);
  });

  it("calls the store without a token when none is known, and fails on its 401", async () => {
    const { run, read, authorizations } = await setup({ "first.json": ddf() });

    await expect(run()).rejects.toMatchObject({ name: "ApiError", status: 401 });

    expect(authorizations).toEqual([null]);
    expect((await read("first.json")).uuid).toBeUndefined();
  });

  it("finds the token in DDF_STORE_TOKEN", async () => {
    const { secret, runWith, read, authorizations } = await setup({ "first.json": ddf() });

    await runWith({ env: { DDF_STORE_URL: storeUrl, DDF_STORE_TOKEN: secret } });

    expect((await read("first.json")).uuid).toBeDefined();
    expect(authorizations).toEqual([`Bearer ${secret}`]);
  });

  it("finds the token in the saved store account, and prefers --store-token", async () => {
    const { secret, fetch, runWith, read, authorizations, requests } = await setup({
      "first.json": ddf(),
    });
    const login = await runCli(["auth", "login", "--store", "--token-stdin", "--url", storeUrl], {
      fetch,
      stdin: secret,
    });
    const config = openConfigFile(login.configDir);
    authorizations.splice(0);

    // --store-token keeps its behaviour: the saved accounts are not consulted, not even their URL.
    await expect(runWith({ config }, "--store-token", "wrong-token")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
    });
    expect(requests.at(-1)?.host).toBe("ddf.cryonet.io");
    await runWith({ config });

    expect(authorizations).toEqual(["Bearer wrong-token", `Bearer ${secret}`]);
    expect((await read("first.json")).uuid).toBeDefined();
  });

  it("fails with the ApiError when the store rejects the token", async () => {
    const { run, read } = await setup({ "first.json": ddf() });

    await expect(
      run("--store-url", storeUrl, "--store-token", "wrong-token"),
    ).rejects.toMatchObject({ name: "ApiError", kind: "store", status: 401 });
    expect((await read("first.json")).uuid).toBeUndefined();
  });
});
