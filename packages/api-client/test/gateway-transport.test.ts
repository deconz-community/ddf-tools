import { describe, expect, it, vi } from "vite-plus/test";
import {
  ApiError,
  config,
  createGatewayClient,
  light,
  sensor,
  type ResponseMismatch,
} from "../src/gateway/index.js";
import { createFakePlugin, FAKE_API_KEY, type ApiMode } from "./support/gateway/fake-plugin.ts";
import { minimalFixture } from "./support/gateway/minimal-fixture.ts";
import { recordingFetch } from "./support/store.ts";

const baseUrl = "http://gateway.test";

function fakeGateway(mode: ApiMode = "normal") {
  const plugin = createFakePlugin({ fixture: minimalFixture(), mode });
  const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch: plugin.fetch });
  return { plugin, client };
}

async function caught(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe("gateway errors", () => {
  it("throws a deconz error with the code and address the gateway reports", async () => {
    const { client } = fakeGateway();
    const error = await caught(client.request(light.get, { id: "99" }));
    expect(error).toMatchObject({ kind: "deconz", code: "resource_not_available", status: 404 });
    expect(error.details).toMatchObject({ type: 3, address: "/lights/99" });
  });

  it.each(["hue", "echo"] as const)(
    "throws the deconz error in %s mode, where the status is rewritten to 200",
    async (mode) => {
      const { client } = fakeGateway(mode);
      const error = await caught(client.request(light.get, { id: "99" }));
      expect(error).toMatchObject({ kind: "deconz", code: "resource_not_available", status: 200 });
      expect(error.details).toMatchObject({ type: 3, address: "/lights/99" });
    },
  );

  it("throws a partial success with the applied changes in partial", async () => {
    const { client, plugin } = fakeGateway();
    // The fixture's light 2 has no `hue`: the fake plugin refuses that field only.
    const error = await caught(client.request(light.setState, { id: "2", on: true, hue: 100 }));
    expect(error).toMatchObject({ kind: "deconz", code: "parameter_not_available" });
    expect(error.details).toMatchObject({ address: "/lights/2/state/hue" });
    expect(error.partial).toEqual({ on: true });
    expect(plugin.get("/lights/2/state")).toMatchObject({ on: true });
  });

  it("throws a network error when fetch fails", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof globalThis.fetch;
    const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch });
    const error = await caught(client.request(light.list));
    expect(error.kind).toBe("network");
  });

  it("throws a network error coded timeout after the timeout", async () => {
    const fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      })) as typeof globalThis.fetch;
    const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch, timeout: 10 });
    const error = await caught(client.request(light.list));
    expect(error).toMatchObject({ kind: "network", code: "timeout" });
  });

  it("throws a network error coded aborted when the signal aborts", async () => {
    const { client } = fakeGateway();
    const controller = new AbortController();
    controller.abort();
    const error = await caught(client.request(light.list, {}, { signal: controller.signal }));
    expect(error).toMatchObject({ kind: "network", code: "aborted" });
  });

  it("throws a parse error on a body that is not JSON", async () => {
    const { fetch } = recordingFetch(() => new Response("<html>proxy error</html>"));
    const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch });
    const error = await caught(client.request(light.list));
    expect(error).toMatchObject({ kind: "parse", code: "invalid_body" });
  });

  it("throws an http error on a non-2xx body that is not a deCONZ error", async () => {
    const { fetch } = recordingFetch(() => new Response("", { status: 503 }));
    const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch });
    const error = await caught(client.request(config.export));
    expect(error).toMatchObject({ kind: "http", status: 503 });
  });
});

describe("gateway parameters and responses", () => {
  it("rejects invalid parameters before calling the gateway", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json([]));
    const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch });
    await expect(client.request(light.setState, { id: "2", bri: 300 })).rejects.toMatchObject({
      kind: "parse",
      code: "invalid_params",
    });
    await expect(
      // @ts-expect-error unknown parameters are refused
      client.request(light.setState, { id: "2", brightness: 10 }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    await expect(client.request(light.setState, { id: "2" })).rejects.toMatchObject({
      kind: "parse",
      code: "invalid_params",
    });
    expect(requests).toHaveLength(0);
  });

  it("sends the colons of a query value as is: the plugin does not decode `%3A`", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json([]));
    const client = createGatewayClient({ baseUrl, apiKey: FAKE_API_KEY, fetch });
    await client.request(sensor.data, {
      id: "13",
      maxrecords: 100,
      fromtime: "2026-12-06T00:00:00",
    });
    expect(new URL(requests[0]!.url).search).toBe("?maxrecords=100&fromtime=2026-12-06T00:00:00");
  });

  it("merges the successes of a write into one object, keyed relative to the request", async () => {
    const { client, plugin } = fakeGateway();
    const result = await client.request(light.setState, { id: "2", on: true, bri: 200 });
    expect(result).toEqual({ on: true, bri: 200 });
    expect(plugin.get("/lights/2/state")).toMatchObject({ on: true, bri: 200 });
  });

  it("returns the body as received with raw", async () => {
    const { client } = fakeGateway();
    const result = await client.request(light.setState, { id: "2", on: true }, { raw: true });
    expect(result).toEqual([{ success: { "/lights/2/state/on": true } }]);
  });

  it("still throws a reported error with raw", async () => {
    const { client } = fakeGateway("hue");
    await expect(client.request(light.get, { id: "99" }, { raw: true })).rejects.toMatchObject({
      kind: "deconz",
    });
  });

  it("accepts a response with an unknown field and reports it without failing", async () => {
    const { client, plugin } = fakeGateway();
    const mismatches: ResponseMismatch[] = [];
    client.setOptions({ onResponseMismatch: (mismatch) => mismatches.push(mismatch) });
    const stored = plugin.get("/lights/2") as Record<string, unknown>;
    stored.brandnewfield = 42;

    const result = await client.request(light.get, { id: "2" });
    expect(result).toMatchObject({ name: "Ceiling", brandnewfield: 42 });
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]!.issues[0]).toMatchObject({
      code: "unrecognized_keys",
      keys: ["brandnewfield"],
    });
  });

  it("reports nothing on the fixture's own resources", async () => {
    const { client } = fakeGateway();
    const onResponseMismatch = vi.fn();
    client.setOptions({ onResponseMismatch });
    await client.request(light.list);
    await client.request(config.get);
    expect(onResponseMismatch).not.toHaveBeenCalled();
  });
});
