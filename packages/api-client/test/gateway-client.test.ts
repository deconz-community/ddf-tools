import { describe, expect, it } from "vite-plus/test";
import { config, createGatewayClient, light } from "../src/gateway/index.js";
import { createFakePlugin, FAKE_API_KEY } from "./support/gateway/fake-plugin.ts";
import { MINIMAL_BRIDGE_ID, minimalFixture } from "./support/gateway/minimal-fixture.ts";
import { recordingFetch } from "./support/store.ts";

const baseUrl = "http://gateway.test";

function fakeGateway() {
  const plugin = createFakePlugin({ fixture: minimalFixture() });
  const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch: plugin.fetch });
  return { plugin, client };
}

describe("gateway client", () => {
  it("calls an authenticated endpoint under /api/<key>", async () => {
    const { client } = fakeGateway();
    const result = await client.request(config.get);
    expect(result.bridgeid).toBe(MINIMAL_BRIDGE_ID);
  });

  it("calls a keyless endpoint without the key", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json({ bridgeid: "X" }));
    const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch });
    await client.request(config.getBasic);
    expect(requests[0]!.url).toBe(`${baseUrl}/api/config`);
  });

  it("sends Accept: application/vnd.ddel.v1.1 by default, and the configured one otherwise", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json({}));
    const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch });
    await client.request(light.list);
    expect(requests[0]!.headers.get("accept")).toBe("application/vnd.ddel.v1.1");

    client.setOptions({ accept: "application/vnd.ddel.v2" });
    await client.request(light.list);
    expect(requests[1]!.headers.get("accept")).toBe("application/vnd.ddel.v2");
  });

  it("builds an endpoint's URL without calling the gateway", () => {
    const { requests, fetch } = recordingFetch(() => Response.json({}));
    const client = createGatewayClient({ baseUrl: `${baseUrl}/`, apiKey: FAKE_API_KEY, fetch });
    expect(client.url(light.get, { id: "2" })).toBe(`${baseUrl}/api/${FAKE_API_KEY}/lights/2`);
    expect(client.url(config.getBasic)).toBe(`${baseUrl}/api/config`);
    expect(requests).toHaveLength(0);
  });

  it("changes its options in place and exposes them read-only", async () => {
    const { client } = fakeGateway();
    client.setOptions({ apiKey: "OTHERKEY00" });
    expect(client.options.apiKey).toBe("OTHERKEY00");
    expect(Object.isFrozen(client.options)).toBe(true);
    await expect(client.request(light.list)).rejects.toMatchObject({
      kind: "deconz",
      code: "unauthorized_user",
      status: 403,
    });
  });
});
