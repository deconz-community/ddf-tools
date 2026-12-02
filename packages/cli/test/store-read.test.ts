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

const ikea = { manufacturer: "IKEA of Sweden", model: "STARKVIND Air purifier" };

describe("store group, anonymous reads", () => {
  it("checks the store's health", async () => {
    const { fetch } = inMemoryStore();

    const result = await runCli(["store", "health", "get", "--json", "-s", storeUrl], { fetch });

    expect(result.code).toBe(0);
    expect(result.json()).toEqual({ status: "healthy" });
    expect(result.stderr).toBe("");
  });

  it("searches bundles with query flags", async () => {
    const { fetch, store, requests } = inMemoryStore();
    store.seedBundle({ id: "starkvind", vendor: "IKEA", devices: [ikea] });
    store.seedBundle({ id: "old", vendor: "IKEA", deprecation_message: "Replaced by starkvind." });
    store.seedBundle({ id: "other", vendor: "Other" });

    const result = await runCli(
      [
        "store",
        "bundle",
        "search",
        "--vendor",
        "ikea",
        "--limit",
        "5",
        "--show-deprecated",
        "--json",
      ],
      { fetch, env: { DDF_STORE_URL: storeUrl } },
    );

    expect(result.code).toBe(0);
    expect(requests.at(-1)?.search).toBe("?limit=5&vendor=ikea&show_deprecated=true");
    expect(result.json()).toMatchObject({ total_count: 2, page: 1, limit: 5 });
  });

  it("gets a bundle and its versions by id, given as a positional", async () => {
    const { fetch, store } = inMemoryStore();
    const uuid = "44444444-4444-4444-8444-444444444444";
    store.seedBundle({
      id: "older",
      ddf_uuid: uuid,
      source_last_modified: "2024-01-01T00:00:00.000Z",
    });
    store.seedBundle({
      id: "newer",
      ddf_uuid: uuid,
      source_last_modified: "2024-02-01T00:00:00.000Z",
    });
    const env = { DDF_STORE_URL: storeUrl };

    const detail = await runCli(["store", "bundle", "get", "older", "--json"], { fetch, env });
    const versions = await runCli(["store", "bundle", "versions", "older", "--json"], {
      fetch,
      env,
    });

    expect(detail.json()).toMatchObject({ id: "older", ddf_uuid: uuid, file_count: 1 });
    expect((versions.json() as { items: Array<{ id: string }> }).items.map(({ id }) => id)).toEqual(
      ["newer", "older"],
    );
  });

  it("gets a store user by id and finds one by public key", async () => {
    const { fetch, store } = inMemoryStore();
    const env = { DDF_STORE_URL: storeUrl };
    const [{ publicKey }] = store.client
      .prepare("SELECT public_key AS publicKey FROM users WHERE id = 'cli-author'")
      .all() as Array<{ publicKey: string }>;

    const byId = await runCli(["store", "user", "get", "cli-author", "--json"], { fetch, env });
    const byKey = await runCli(["store", "user", "find", "--public-key", publicKey, "--json"], {
      fetch,
      env,
    });

    expect(byId.json()).toMatchObject({ id: "cli-author", username: "cli-author" });
    expect(byKey.json()).toMatchObject({ id: "cli-author", public_key: publicKey });
  });
});

describe("store URL", () => {
  async function storeHit(args: string[], env: Record<string, string> = {}) {
    const urls: string[] = [];
    await runCli(args, {
      env,
      fetch: async (input) => {
        urls.push(new Request(input).url);
        return Response.json({ status: "healthy" });
      },
    });
    return urls;
  }

  it("accepts -s, --store-url at any level after store", async () => {
    const url = "http://elsewhere.test";
    for (const args of [
      ["store", "-s", url, "health", "get"],
      ["store", "health", "--store-url", url, "get"],
      ["store", "health", "get", "-s", url],
    ]) {
      expect(await storeHit(args), args.join(" ")).toEqual([`${url}/health`]);
    }
  });

  it("prefers the flag, then DDF_STORE_URL, then the official store", async () => {
    const env = { DDF_STORE_URL: "http://env.test" };

    expect(await storeHit(["store", "health", "get", "-s", "http://flag.test"], env)).toEqual([
      "http://flag.test/health",
    ]);
    expect(await storeHit(["store", "health", "get"], env)).toEqual(["http://env.test/health"]);
    expect(await storeHit(["store", "health", "get"])).toEqual(["https://ddf.cryonet.io/health"]);
  });
});

describe("store errors and exit codes", () => {
  it("exits 4 with a JSON error on stderr for an unknown bundle", async () => {
    const { fetch } = inMemoryStore();

    const result = await runCli(["store", "bundle", "get", "missing", "--json", "-s", storeUrl], {
      fetch,
    });

    expect(result.code).toBe(4);
    expect(result.stdout).toBe("");
    expect(result.error()).toEqual({
      error: {
        kind: "store",
        code: "bundle_not_found",
        message: expect.any(String),
        hint: expect.any(String),
      },
    });
  });

  it("exits 3 with the sign-in hint when the store refuses the caller", async () => {
    const result = await runCli(["store", "health", "get", "--json"], {
      fetch: async () =>
        Response.json(
          { error: { code: "unauthenticated", message: "Sign in first." } },
          { status: 401 },
        ),
    });

    expect(result.code).toBe(3);
    expect(result.error().error).toMatchObject({ kind: "store", code: "unauthenticated" });
    expect(result.error().error.hint).toContain("auth login --store");
  });

  it("exits 5 when the store cannot be reached", async () => {
    const result = await runCli(["store", "health", "get", "--json"], {
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });

    expect(result.code).toBe(5);
    expect(result.error().error).toMatchObject({ kind: "network" });
    expect(result.error().error.hint).toContain("--store-url");
  });

  it("exits 2 before any request when a parameter is invalid", async () => {
    const { fetch, requests } = inMemoryStore();

    const result = await runCli(
      ["store", "bundle", "search", "--limit", "many", "--json", "-s", storeUrl],
      { fetch },
    );

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({ kind: "parse", code: "invalid_params" });
    expect(requests).toEqual([]);
  });

  it("exits 2 with a JSON error for an unknown option", async () => {
    const result = await runCli(["store", "health", "get", "--nope", "--json"]);

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({ kind: "usage", code: "commander.unknownOption" });
  });

  it("prints a human error and hint on stderr by default", async () => {
    const { fetch } = inMemoryStore();

    const result = await runCli(["store", "bundle", "get", "missing", "-s", storeUrl], { fetch });

    expect(result.code).toBe(4);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^Error: .+\nHint: .+\n$/);
  });
});

describe("what the store group exposes", () => {
  it("generates no command for writes, internal endpoints or files", async () => {
    for (const args of [
      ["store", "uuid", "generate"],
      ["store", "bundle", "deprecate", "x"],
      ["store", "bundle", "download", "x"],
      ["store", "account", "get"],
      ["store", "auth", "login"],
      ["store", "token", "list"],
      ["store", "avatar", "get", "x"],
    ]) {
      const result = await runCli([...args, "--json"]);
      expect(result.code, args.join(" ")).toBe(2);
      expect(result.error().error.kind).toBe("usage");
    }
  });
});

describe("an unexpected response", () => {
  it("is printed anyway, with a warning on stderr", async () => {
    const result = await runCli(["store", "health", "get", "--json"], {
      fetch: async () => Response.json({ status: "sleepy" }),
    });

    expect(result.code).toBe(0);
    expect(result.json()).toEqual({ status: "sleepy" });
    expect(result.stderr).toContain("does not match");
  });
});
