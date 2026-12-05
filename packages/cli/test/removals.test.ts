import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { runCli } from "./support.js";

const ddf = resolve(
  import.meta.dirname,
  "../../vscode-extension/sample-data/devices/ikea/starkvind_air_purifier.json",
);

/** A fetch that records every request instead of reaching the network. */
function recordRequests() {
  const requests: string[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(`${request.method} ${request.url}`);
    return Response.json({});
  }) as typeof globalThis.fetch;
  return { requests, fetch };
}

async function ddfDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "ddf-cli-removals-"));
  await writeFile(join(directory, "first.json"), JSON.stringify({ schema: "devcap1.schema.json" }));
  return directory;
}

interface Entry {
  name: string;
  commands?: Entry[];
  options?: Array<{ name: string }>;
}

async function catalogue(args: string[]) {
  const result = await runCli([...args, "--help", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  return result.json() as Entry;
}

describe("--store-token is removed", () => {
  it("is not in --help nor in --help --json", async () => {
    for (const path of [["bundle"], ["bulk", "uuid"]]) {
      const help = await runCli([...path, "--help"]);
      const entry = await catalogue(path);
      expect(help.stdout, path.join(" ")).not.toContain("--store-token");
      expect(
        entry.options?.map(({ name }) => name),
        path.join(" "),
      ).not.toContain("--store-token");
    }
  });

  it("exits 2 with a hint that names DDF_STORE_TOKEN and auth login --store, without a request", async () => {
    const directory = await ddfDirectory();
    for (const args of [
      ["bundle", ddf, "--upload", "--store-token", "x"],
      ["bulk", "uuid", directory, "--store-token", "x"],
    ]) {
      const { requests, fetch } = recordRequests();
      const result = await runCli([...args, "--json"], { fetch });
      expect([result.code, result.stdout], args.join(" ")).toEqual([2, ""]);
      expect(result.error().error, args.join(" ")).toMatchObject({
        kind: "usage",
        code: "removed_option",
        message: expect.stringContaining("--store-token"),
        hint: expect.stringMatching(
          /DDF_STORE_TOKEN.*auth login --store|auth login --store.*DDF_STORE_TOKEN/,
        ),
      });
      expect(requests, args.join(" ")).toEqual([]);
    }
  });
});

describe("bundle --private-key is removed", () => {
  it("is not in --help nor in --help --json, and --private-key-stdin is", async () => {
    const help = await runCli(["bundle", "--help"]);
    const names = (await catalogue(["bundle"])).options?.map(({ name }) => name);
    expect(help.stdout).not.toMatch(/--private-key(?!-stdin)/);
    expect(names).not.toContain("--private-key");
    expect(names).toContain("--private-key-stdin");
  });

  it("exits 2 with a hint that names --private-key-stdin, without a request", async () => {
    const { requests, fetch } = recordRequests();
    const result = await runCli(["bundle", ddf, "--upload", "--private-key", "00", "--json"], {
      fetch,
    });
    expect([result.code, result.stdout]).toEqual([2, ""]);
    expect(result.error().error).toMatchObject({
      kind: "usage",
      code: "removed_option",
      message: expect.stringContaining("--private-key"),
      hint: expect.stringContaining("--private-key-stdin"),
    });
    expect(requests).toEqual([]);
  });
});

describe("upload and bulk upload are removed", () => {
  it("are not in --help nor in the catalogue, and bulk lists only uuid", async () => {
    const root = await runCli(["--help"]);
    const bulk = await runCli(["bulk", "--help"]);

    expect(root.stdout).not.toMatch(/^\s+upload\b/m);
    expect((await catalogue([])).commands?.map(({ name }) => name)).not.toContain("upload");
    expect((await catalogue(["bulk"])).commands?.map(({ name }) => name)).toEqual(["uuid"]);
    expect(bulk.stdout).not.toMatch(/^\s+upload\b/m);
  });

  it("exit 2 with a store bundle upload hint whatever the arguments, without a request", async () => {
    for (const args of [
      ["upload"],
      ["upload", "a.ddb", "--store-token", "t", "--store-bundle-status", "beta"],
      ["bulk", "upload", "missing", "--unknown", "--read-only"],
      ["--read-only", "upload", "x.ddb"],
    ]) {
      const { requests, fetch } = recordRequests();
      const result = await runCli([...args, "--json"], { fetch });
      expect([result.code, result.stdout], args.join(" ")).toEqual([2, ""]);
      expect(result.error().error, args.join(" ")).toMatchObject({
        kind: "usage",
        code: "removed_command",
        hint: expect.stringContaining("store bundle upload"),
      });
      expect(requests, args.join(" ")).toEqual([]);
    }
  });

  it("say so in human output too", async () => {
    const result = await runCli(["bulk", "upload", "dir"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("store bundle upload");
  });
});

describe("bundle --store-bundle-status is renamed --state", () => {
  it("exits 2 with a message that gives --state, and is not in the catalogue", async () => {
    const { requests, fetch } = recordRequests();

    const result = await runCli(
      ["bundle", ddf, "--upload", "--store-bundle-status", "beta", "--json"],
      {
        fetch,
      },
    );

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({
      kind: "usage",
      code: "removed_option",
      message: expect.stringContaining("--state"),
    });
    expect(requests).toEqual([]);
    const options = (await catalogue(["bundle"])).options?.map(({ name }) => name);
    expect(options).not.toContain("--store-bundle-status");
    expect(options).toEqual(expect.arrayContaining(["--state", "--out-dir", "--output", "--json"]));
  });
});
