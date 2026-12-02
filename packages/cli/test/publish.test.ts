import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiError, createStoreClient } from "../../api-client/src/store/index.js";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { collectBundleFiles, publishBundles, type BundleSource } from "../src/store/publish.js";

const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A store client whose upload requests answer with `respond`, one call per request. */
function fakeStore(respond: (names: string[], call: number) => Response | Error) {
  const calls: string[][] = [];
  const client = createStoreClient({
    baseUrl: "http://store.test",
    fetch: (async (input, init) => {
      const form = await new Request(input, init).formData();
      const names = form.getAll("files").map((file) => (file as File).name);
      calls.push(names);
      const answer = respond(names, calls.length);
      if (answer instanceof Error) throw answer;
      return answer;
    }) as typeof fetch,
  });
  return { client, calls };
}

const accepted = (names: string[]) =>
  Response.json({
    results: names.map((file) => ({ file, success: true, id: `id-${file}` })),
  });

function sources(count: number): BundleSource[] {
  return Array.from({ length: count }, (_, index) => ({
    file: `dir/${index}.ddb`,
    name: `${index}.ddb`,
    load: async () => new Blob([String(index)]),
  }));
}

describe("publishBundles", () => {
  it("sends batches and gives one result per file, in order, with its download URL", async () => {
    const { client, calls } = fakeStore(accepted);

    const results = await publishBundles(client, sources(5), "alpha", { batchSize: 2 });

    expect(calls).toEqual([["0.ddb", "1.ddb"], ["2.ddb", "3.ddb"], ["4.ddb"]]);
    expect(results[0]).toEqual({
      file: "dir/0.ddb",
      success: true,
      id: "id-0.ddb",
      url: "http://store.test/v1/bundles/id-0.ddb/download",
    });
    expect(results.map(({ file }) => file)).toEqual(sources(5).map(({ file }) => file));
  });

  it("reports a file that cannot be read without sending it", async () => {
    const { client, calls } = fakeStore(accepted);
    const [first, second] = sources(2);

    const results = await publishBundles(
      client,
      [
        first!,
        {
          ...second!,
          load: async () => {
            throw new Error("EACCES");
          },
        },
      ],
      "alpha",
    );

    expect(calls).toEqual([["0.ddb"]]);
    expect(results[1]).toEqual({
      file: "dir/1.ddb",
      success: false,
      error: { code: "read_failed", message: "EACCES" },
    });
  });

  it("throws when the first request fails, so nothing was published", async () => {
    const { client } = fakeStore(() => new TypeError("fetch failed"));

    await expect(publishBundles(client, sources(3), "alpha")).rejects.toBeInstanceOf(ApiError);
  });

  it("after a published batch, reports a failed request on its files and stops", async () => {
    const { client, calls } = fakeStore((names, call) =>
      call === 1 ? accepted(names) : new TypeError("fetch failed"),
    );

    const results = await publishBundles(client, sources(5), "alpha", { batchSize: 2 });

    expect(calls).toHaveLength(2);
    expect(results.map((entry) => entry.success)).toEqual([true, true, false, false, false]);
    expect(results[2]).toMatchObject({
      file: "dir/2.ddb",
      success: false,
      error: { code: "request_failed" },
    });
    expect(results[4]).toMatchObject({ success: false, error: { code: "not_sent" } });
  });
});

describe("collectBundleFiles", () => {
  it("keeps the given order, walks directories recursively, sorted, and skips duplicates", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "ddf-cli-collect-"));
    cleanups.push(() => rm(cwd, { recursive: true, force: true }));
    for (const file of ["z.ddb", "dir/b.DDB", "dir/a/c.ddb", "dir/readme.md"]) {
      await mkdir(join(cwd, file, ".."), { recursive: true });
      await writeFile(join(cwd, file), "");
    }

    const files = await collectBundleFiles(["z.ddb", "dir", "./z.ddb"], cwd);

    expect(files).toEqual([
      { file: "z.ddb", path: join(cwd, "z.ddb") },
      { file: join("dir", "a/c.ddb"), path: join(cwd, "dir/a/c.ddb") },
      { file: join("dir", "b.DDB"), path: join(cwd, "dir/b.DDB") },
    ]);
  });
});
