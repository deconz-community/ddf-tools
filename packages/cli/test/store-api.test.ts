import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createStoreWithAuthor, runCli, storeUrl } from "./support.js";

const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function inMemoryStore() {
  const author = createStoreWithAuthor();
  cleanups.push(() => author.store.client.close());
  return author;
}

/** A store that records each request and its JSON body, and answers `{ ok: true }`. */
function recording() {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const text = await request.text();
    calls.push({ method: request.method, url: request.url, body: text ? JSON.parse(text) : null });
    return Response.json({ ok: true });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

describe("store api", () => {
  it("calls a raw path relative to the store root and prints JSON", async () => {
    const { fetch, store } = inMemoryStore();
    store.seedBundle({ id: "b1", vendor: "IKEA" });

    const result = await runCli(
      ["store", "api", "GET", "/v1/bundles?vendor=IKEA", "-s", storeUrl],
      {
        fetch,
      },
    );

    expect(result.code).toBe(0);
    expect(result.json()).toMatchObject({ total_count: 1, items: [{ id: "b1" }] });
  });

  it("calls a named endpoint with typed --param values, even in human mode", async () => {
    const { fetch, store, requests } = inMemoryStore();
    store.seedBundle({ id: "b1" });

    const result = await runCli(
      ["store", "api", "bundle.search", "--param", "limit=1", "--param", "show_deprecated=true"],
      { fetch, env: { DDF_STORE_URL: storeUrl, DDF_OUTPUT: "human" } },
    );

    expect(result.code).toBe(0);
    expect(requests.at(-1)?.search).toBe("?limit=1&show_deprecated=true");
    expect(result.json()).toMatchObject({ total_count: 1, limit: 1 });
  });

  it("validates a named endpoint's parameters before sending", async () => {
    const { calls, fetch } = recording();

    const result = await runCli(["store", "api", "bundle.get", "--json"], { fetch });

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({ kind: "parse", code: "invalid_params" });
    expect(calls).toEqual([]);
  });

  it("merges --param over --body, given inline, from a file or from stdin", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ddf-cli-api-"));
    const file = join(directory, "body.json");
    await writeFile(file, '{ "count": 2 }');

    for (const [body, stdin] of [
      ['{ "count": 2 }', undefined],
      [`@${file}`, undefined],
      ["-", '{ "count": 2 }'],
    ] as const) {
      const { calls, fetch } = recording();
      const merged = await runCli(
        ["store", "api", "uuid.generate", "--body", body, "--param", "count=3"],
        { fetch, stdin },
      );
      const alone = await runCli(["store", "api", "uuid.generate", "--body", body], {
        fetch,
        stdin,
      });
      expect([merged.code, alone.code], body).toEqual([0, 0]);
      expect(calls.map((call) => call.body)).toEqual([{ count: 3 }, { count: 2 }]);
    }
  });

  it("sends a raw body with a raw path", async () => {
    const { calls, fetch } = recording();

    const result = await runCli(["store", "api", "POST", "/v1/ddf-uuids", "--body", '{"count":1}']);
    const sent = await runCli(["store", "api", "POST", "/v1/ddf-uuids", "--body", '{"count":1}'], {
      fetch,
    });

    expect(result.code).toBe(5);
    expect(sent.code).toBe(0);
    expect(calls).toEqual([
      { method: "POST", url: "https://ddf.cryonet.io/v1/ddf-uuids", body: { count: 1 } },
    ]);
  });

  it("prints null for an empty success response to a raw path", async () => {
    const fetch = (async () => new Response(null, { status: 204 })) as typeof globalThis.fetch;

    const result = await runCli(["store", "api", "POST", "/v1/auth/logout"], { fetch });

    expect(result.code).toBe(0);
    expect(result.json()).toBeNull();
  });

  it("prints the response as received with --raw", async () => {
    const { fetch } = recording();

    const result = await runCli(["store", "api", "GET", "/health", "--raw"], { fetch });

    expect(result.json()).toEqual({ ok: true });
  });

  it("refuses a body that is not a JSON object, an unknown endpoint or a misplaced path", async () => {
    for (const args of [
      ["store", "api", "uuid.generate", "--body", "[1]"],
      ["store", "api", "uuid.generate", "--body", "{nope"],
      ["store", "api", "uuid.generate", "--body", "@/does/not/exist.json"],
      ["store", "api", "nope.nope"],
      ["store", "api", "auth.login"],
      ["store", "api", "bundle.upload", "--param", "state=alpha"],
      ["store", "api", "bundle.get", "/v1/bundles/x"],
      ["store", "api", "bundle.download", "--param", "id=x"],
      ["store", "api", "GET", "v1/bundles"],
      ["store", "api", "GET", "/v1/bundles", "--body", "{}"],
      ["store", "api", "GET", "/v1/bundles", "--param", "a=b"],
      ["store", "api", "bundle.get", "--param", "id"],
    ]) {
      const result = await runCli([...args, "--json"]);
      expect(result.code, args.join(" ")).toBe(2);
      expect(result.error().error.kind, args.join(" ")).toBe("usage");
    }
  });

  it("documents the raw path form in its help", async () => {
    const result = await runCli(["store", "api", "--help"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("include the /v1 prefix");
    expect(result.stdout).toContain("/health");
  });
});
