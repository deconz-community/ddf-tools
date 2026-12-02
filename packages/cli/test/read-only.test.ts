import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { runCli } from "./support.js";

/** A fetch that fails the test if anything reaches the network. */
function noRequests() {
  const requests: string[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(`${request.method} ${request.url}`);
    return Response.json({ status: "healthy" });
  }) as typeof globalThis.fetch;
  return { requests, fetch };
}

function expectPolicyRefusal(result: Awaited<ReturnType<typeof runCli>>) {
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.error().error).toMatchObject({ kind: "policy", code: "read_only" });
  expect(result.error().error.hint).toEqual(expect.any(String));
}

describe("read-only mode", () => {
  it("refuses a non-GET store api call, from the flag at any level or DDF_READ_ONLY", async () => {
    for (const [args, env] of [
      [["--read-only", "store", "api", "POST", "/v1/ddf-uuids", "--json"], {}],
      [["store", "--read-only", "api", "POST", "/v1/ddf-uuids", "--json"], {}],
      [["store", "api", "uuid.generate", "--param", "count=1", "--read-only", "--json"], {}],
      [["store", "api", "DELETE", "/v1/me/tokens/x", "--json"], { DDF_READ_ONLY: "1" }],
    ] as const) {
      const { requests, fetch } = noRequests();
      const result = await runCli([...args], { fetch, env });
      expectPolicyRefusal(result);
      expect(requests, args.join(" ")).toEqual([]);
    }
  });

  it("still allows reads", async () => {
    const { requests, fetch } = noRequests();
    const env = { DDF_READ_ONLY: "1" };

    const generated = await runCli(["store", "health", "get", "--json"], { fetch, env });
    const api = await runCli(["store", "api", "GET", "/health", "--read-only"], { fetch, env });

    expect(generated.code).toBe(0);
    expect(api.code).toBe(0);
    expect(requests).toHaveLength(2);
  });

  it("is not turned off by DDF_READ_ONLY=0 when the flag is given", async () => {
    const { fetch } = noRequests();

    const result = await runCli(
      ["store", "api", "POST", "/v1/ddf-uuids", "--read-only", "--json"],
      {
        fetch,
        env: { DDF_READ_ONLY: "0" },
      },
    );

    expectPolicyRefusal(result);
  });

  it("refuses bundle --upload before building anything", async () => {
    const { requests, fetch } = noRequests();
    const ddf = resolve(
      import.meta.dirname,
      "../../vscode-extension/sample-data/devices/ikea/starkvind_air_purifier.json",
    );

    const result = await runCli(["bundle", ddf, "--upload", "--read-only"], { fetch });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Read-only mode refuses to upload bundles");
    expect(requests).toEqual([]);
  });

  it("refuses bulk uuid and leaves the DDFs untouched", async () => {
    const { requests, fetch } = noRequests();
    const directory = await mkdtemp(join(tmpdir(), "ddf-cli-read-only-"));
    const file = join(directory, "first.json");
    await writeFile(file, JSON.stringify({ schema: "devcap1.schema.json" }));

    const result = await runCli(["--json", "bulk", "uuid", directory, "-s", "http://store.test"], {
      fetch,
      env: { DDF_READ_ONLY: "true" },
    });

    expectPolicyRefusal(result);
    expect(requests).toEqual([]);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ schema: "devcap1.schema.json" });
  });

  it("refuses upload and bulk upload before reading anything", async () => {
    for (const [args, env] of [
      [["--read-only", "upload", "missing.ddb", "--store-token", "t"], { DDF_OUTPUT: "json" }],
      [["upload", "missing.ddb", "--store-token", "t", "--read-only"], { DDF_OUTPUT: "json" }],
      [
        ["bulk", "upload", "missing", "--store-token", "t"],
        { DDF_READ_ONLY: "1", DDF_OUTPUT: "json" },
      ],
    ] as const) {
      const { requests, fetch } = noRequests();
      const result = await runCli([...args], { fetch, env });
      expectPolicyRefusal(result);
      expect(requests, args.join(" ")).toEqual([]);
    }
  });
});
