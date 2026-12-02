import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { bundle, createStoreClient } from "../src/store/index.js";
import { inMemoryStore, storeUrl } from "./support/store.js";

describe("store bundle endpoints", () => {
  it("gets a bundle's details", async () => {
    const { fetch, seedBundle } = inMemoryStore();
    seedBundle({ id: "bundle-one", vendor: "IKEA", product: "Starkvind" });
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    const detail = await client.request(bundle.get, { id: "bundle-one" });

    expect(detail).toMatchObject({ id: "bundle-one", vendor: "IKEA", product: "Starkvind" });
  });

  it("searches bundles with typed filters", async () => {
    const { fetch, seedBundle } = inMemoryStore();
    const { id } = seedBundle({ vendor: "IKEA" });
    seedBundle({ vendor: "Other" });
    seedBundle({ vendor: "IKEA old", deprecation_message: "Replaced by a newer DDF." });
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    const result = await client.request(bundle.search, { vendor: "ikea", page: 1, limit: 5 });
    const withDeprecated = await client.request(bundle.search, {
      vendor: "ikea",
      show_deprecated: true,
    });

    expect(result.items.map((item) => item.id)).toEqual([id]);
    expect(result).toMatchObject({ total_count: 1, page: 1, limit: 5 });
    expect(withDeprecated.total_count).toBe(2);
    expectTypeOf<(typeof result.items)[number]["signatures"][number]["type"]>().toEqualTypeOf<
      "system" | "user"
    >();
  });

  it("searches without any parameter", async () => {
    const { fetch, seedBundle } = inMemoryStore();
    seedBundle();
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    expect((await client.request(bundle.search)).total_count).toBe(1);
  });

  it("lists every version of a bundle's DDF, newest first", async () => {
    const { fetch, seedBundle } = inMemoryStore();
    const uuid = "44444444-4444-4444-8444-444444444444";
    seedBundle({ id: "older", ddf_uuid: uuid, source_last_modified: "2024-01-01T00:00:00.000Z" });
    seedBundle({ id: "newer", ddf_uuid: uuid, source_last_modified: "2024-02-01T00:00:00.000Z" });
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    const versions = await client.request(bundle.versions, { id: "older" });

    expect(versions.items.map((item) => item.id)).toEqual(["newer", "older"]);
    expect(versions.total_count).toBe(2);
  });

  it("downloads a bundle's original bytes as a Blob", async () => {
    const { fetch, seedBundle } = inMemoryStore();
    const content = Buffer.from([0, 255, 1, 254, 2]);
    const { id } = seedBundle({ content });
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    const blob = await client.request(bundle.download, { id });

    expect(blob).toBeInstanceOf(Blob);
    expect(Buffer.from(await blob.arrayBuffer()).equals(content)).toBe(true);
  });

  it("names the downloaded file after the store's Content-Disposition", async () => {
    const { fetch, seedBundle } = inMemoryStore();
    const { id } = seedBundle({ id: "abcdef0123456789", product: "Starkvind Air" });
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    const file = await client.request(bundle.download, { id });

    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe("starkvind-air-0123456789.ddb");
  });

  it("keeps a plain Blob when the response names no file", async () => {
    const client = createStoreClient({
      baseUrl: storeUrl,
      fetch: async () => new Response(new Uint8Array([1, 2])),
    });

    const blob = await client.request(bundle.download, { id: "x" });

    expect(blob).not.toBeInstanceOf(File);
    expect(blob.size).toBe(2);
  });

  it("gives the download URL of a bundle without calling the store", () => {
    const client = createStoreClient({ baseUrl: "https://store.example/", fetch: undefined });

    expect(client.url(bundle.download, { id: "bundle/one" })).toBe(
      "https://store.example/v1/bundles/bundle%2Fone/download",
    );
  });
});
