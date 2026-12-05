import { ApiError, config, ddf } from "@deconz-community/api-client/gateway";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createActor, fromCallback, waitFor } from "xstate";
import { fakeGateway } from "../../../../packages/api-client/test/support/gateway/client.ts";
import {
  bundleHash,
  ddfBundle,
} from "../../../../packages/api-client/test/support/gateway/ddf-bundle.ts";
import { FAKE_API_KEY } from "../../../../packages/api-client/test/support/gateway/fake-plugin.ts";
import { MINIMAL_BRIDGE_ID } from "../../../../packages/api-client/test/support/gateway/minimal-fixture.ts";
import type { GatewayCredentials } from "./app";
import { gatewayMachine, gatewayRequest } from "./gateway";

const URL = "http://gateway.test";

/**
 * The fake gateway, whose descriptor list follows the uploads, as the plugin's
 * does once it has read a new bundle.
 */
function gatewayWithBundles() {
  const gateway = fakeGateway();
  gateway.plugin.set("/ddf/descriptors", {});
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await gateway.plugin.fetch(input, init);
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/ddf/bundles") && response.ok) {
      const [{ success }] = (await response.clone().json()) as [{ success: { id: string } }];
      const descriptors = gateway.plugin.get("/ddf/descriptors") as Record<string, unknown>;
      gateway.plugin.set("/ddf/descriptors", {
        ...descriptors,
        [success.id]: { file_hash: success.id, product: "Motion", device_identifiers: [] },
      });
    }
    return response;
  };
  return { ...gateway, fetch };
}

function credentials(overrides: Partial<GatewayCredentials> = {}): GatewayCredentials {
  return {
    id: MINIMAL_BRIDGE_ID,
    name: "Phoscon-GW",
    apiKey: FAKE_API_KEY,
    URIs: { api: [URL], websocket: [] },
    ...overrides,
  };
}

function startGateway(input: { credentials: GatewayCredentials; fetch: typeof fetch }) {
  // The websocket is the browser's (VueUse); it is not part of these tests.
  const machine = gatewayMachine.provide({
    actors: { connectToGatewayWebsocket: fromCallback(() => {}) },
  });
  return createActor(machine, { input }).start();
}

beforeEach(() => {
  vi.stubGlobal("toast", { info() {}, success() {}, warning() {}, error() {} });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("gateway machine", () => {
  it("goes online with valid credentials and loads the configuration", async () => {
    const { fetch } = gatewayWithBundles();
    const actor = startGateway({ credentials: credentials(), fetch });

    const snapshot = await waitFor(actor, (s) => s.context.config !== undefined, {
      timeout: 5000,
    });

    expect(snapshot.matches("online")).toBe(true);
    expect(snapshot.context.config?.bridgeid).toBe(MINIMAL_BRIDGE_ID);
    actor.stop();
  });

  it("reports an invalid API key", async () => {
    const { fetch } = gatewayWithBundles();
    const actor = startGateway({ credentials: credentials({ apiKey: "WRONGKEY00" }), fetch });

    await waitFor(actor, (s) => s.matches({ offline: { error: "invalidApiKey" } }), {
      timeout: 5000,
    });
    actor.stop();
  });

  it("reports another gateway answering at the address", async () => {
    const { fetch } = gatewayWithBundles();
    const actor = startGateway({ credentials: credentials({ id: "00212EFFFF00FFFF" }), fetch });

    await waitFor(actor, (s) => s.matches({ offline: { error: "bridgeIdMismatch" } }), {
      timeout: 5000,
    });
    actor.stop();
  });

  it("reports a gateway that does not answer", async () => {
    const fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof globalThis.fetch;
    const actor = startGateway({ credentials: credentials(), fetch });

    await waitFor(actor, (s) => s.matches({ offline: { error: "unreachable" } }), {
      timeout: 5000,
    });
    actor.stop();
  });

  it("refreshes its bundle list by itself after a DDF bundle upload", async () => {
    const { fetch } = gatewayWithBundles();
    const actor = startGateway({ credentials: credentials(), fetch });
    await waitFor(actor, (s) => s.matches("online"), { timeout: 5000 });

    const content = ddfBundle({ product: "Motion" });
    const hash = bundleHash(new Uint8Array(await content.arrayBuffer()))!;
    const uploaded = new Promise((resolve, reject) =>
      actor.send(
        gatewayRequest(
          ddf.uploadBundle,
          { data: { name: "motion.ddb", content } },
          resolve,
          reject,
        ),
      ),
    );

    await expect(uploaded).resolves.toEqual({ id: hash });
    const snapshot = await waitFor(actor, (s) => s.context.bundles.has(hash), { timeout: 5000 });
    expect(snapshot.context.bundles.get(hash)?.product).toBe("Motion");
    actor.stop();
  });

  it("rejects a request the gateway refuses with its ApiError", async () => {
    const { fetch } = gatewayWithBundles();
    const actor = startGateway({ credentials: credentials(), fetch });
    await waitFor(actor, (s) => s.matches("online"), { timeout: 5000 });

    const result = new Promise((resolve, reject) =>
      actor.send(gatewayRequest(ddf.getBundle, { hash: "0".repeat(64) }, resolve, reject)),
    );

    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({ code: "resource_not_available" });
    actor.stop();
  });

  it("answers requests with the typed result", async () => {
    const { fetch } = gatewayWithBundles();
    const actor = startGateway({ credentials: credentials(), fetch });
    await waitFor(actor, (s) => s.matches("online"), { timeout: 5000 });

    const result = await new Promise((resolve, reject) =>
      actor.send(gatewayRequest(config.get, undefined, resolve, reject)),
    );

    expect(result).toMatchObject({ bridgeid: MINIMAL_BRIDGE_ID });
    actor.stop();
  });
});
