import { describe, expect, it } from "vite-plus/test";
import { findGateway, light } from "../src/gateway/index.js";
import { createFakePlugin, FAKE_API_KEY } from "./support/gateway/fake-plugin.ts";
import { MINIMAL_BRIDGE_ID, minimalFixture } from "./support/gateway/minimal-fixture.ts";

const reachable = "http://192.0.2.1:8080";
const unreachable = "http://192.0.2.99:8080";

/** One fake gateway answering on `reachable`; every other host is down. */
function network() {
  const plugin = createFakePlugin({ fixture: minimalFixture() });
  const fetch = (async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== reachable) throw new TypeError("fetch failed");
    return plugin.fetch(input, init);
  }) as typeof globalThis.fetch;
  return { plugin, fetch };
}

describe("findGateway", () => {
  it("ok: the gateway with a working client and its configuration", async () => {
    const { fetch } = network();
    const result = await findGateway({
      uris: [unreachable, reachable],
      apiKey: FAKE_API_KEY,
      bridgeId: MINIMAL_BRIDGE_ID,
      fetch,
    });
    expect(result.code).toBe("ok");
    if (result.code !== "ok") return;
    expect(result.gateway).toMatchObject({ uri: reachable, bridgeId: MINIMAL_BRIDGE_ID });
    expect(result.gateway.config.whitelist).toBeTypeOf("object");
    await expect(result.gateway.client.request(light.list)).resolves.toBeTypeOf("object");
  });

  it("ok without an expected bridge ID", async () => {
    const { fetch } = network();
    const result = await findGateway({ uris: [reachable], apiKey: FAKE_API_KEY, fetch });
    expect(result.code).toBe("ok");
  });

  it("invalid_api_key: the gateway answers but refuses the key", async () => {
    const { fetch } = network();
    const result = await findGateway({ uris: [reachable], apiKey: "WRONGKEY00", fetch });
    expect(result).toMatchObject({
      code: "invalid_api_key",
      gateway: { uri: reachable, bridgeId: MINIMAL_BRIDGE_ID },
    });
  });

  it("invalid_api_key without a key: the gateway is found, ready to ask for one", async () => {
    const { fetch } = network();
    const result = await findGateway({ uris: [reachable], fetch });
    expect(result.code).toBe("invalid_api_key");
  });

  it("bridge_id_mismatch: another gateway answers at that address", async () => {
    const { fetch } = network();
    const result = await findGateway({
      uris: [reachable],
      apiKey: FAKE_API_KEY,
      bridgeId: "00212EFFFF0000FF",
      fetch,
    });
    expect(result).toMatchObject({
      code: "bridge_id_mismatch",
      expected: "00212EFFFF0000FF",
      gateway: { uri: reachable, bridgeId: MINIMAL_BRIDGE_ID },
    });
  });

  it("unreachable: no address answers", async () => {
    const { fetch } = network();
    const result = await findGateway({ uris: [unreachable], apiKey: FAKE_API_KEY, fetch });
    expect(result).toEqual({ code: "unreachable" });
  });

  it("unreachable: an address answers something that is not a gateway", async () => {
    const fetch = (async () => new Response("<html></html>")) as typeof globalThis.fetch;
    const result = await findGateway({ uris: [reachable], fetch });
    expect(result).toEqual({ code: "unreachable" });
  });

  it("config_failed: the gateway answers without a key, but the keyed call fails", async () => {
    const { fetch: gateway } = network();
    const fetch = (async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === `/api/${FAKE_API_KEY}/config`) return new Response("{ not json");
      return gateway(input, init);
    }) as typeof globalThis.fetch;
    const result = await findGateway({ uris: [reachable], apiKey: FAKE_API_KEY, fetch });
    expect(result).toMatchObject({
      code: "config_failed",
      gateway: { uri: reachable, bridgeId: MINIMAL_BRIDGE_ID },
      error: { name: "ApiError", kind: "parse" },
    });
  });

  it("never throws an ApiError for these outcomes", async () => {
    const { fetch } = network();
    for (const options of [
      { uris: [unreachable] },
      { uris: [reachable], apiKey: "WRONGKEY00" },
      { uris: [reachable], bridgeId: "OTHER" },
      { uris: [] },
    ]) {
      await expect(findGateway({ ...options, fetch })).resolves.toHaveProperty("code");
    }
  });
});
