import { describe, expect, it } from "vite-plus/test";
import { createStoreClient, health } from "../src/store/index.js";
import { inMemoryStore, recordingFetch, storeUrl } from "./support/store.js";

describe("store health", () => {
  it("reports a healthy store", async () => {
    const { fetch } = inMemoryStore();
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    expect(await client.request(health.get)).toEqual({ status: "healthy" });
  });

  it("is served at the store's root, outside /v1", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json({ status: "healthy" }));
    const client = createStoreClient({ baseUrl: "https://store.example", fetch });

    await client.request(health.get);

    expect(requests[0]!.url).toBe("https://store.example/health");
    expect(client.url(health.get)).toBe("https://store.example/health");
  });
});
