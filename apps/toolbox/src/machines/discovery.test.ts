import { PHOSCON_DISCOVERY_URL } from "@deconz-community/api-client/gateway";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createActor, waitFor } from "xstate";
import { fakeGateway } from "../../../../packages/api-client/test/support/gateway/client.ts";
import { MINIMAL_BRIDGE_ID } from "../../../../packages/api-client/test/support/gateway/minimal-fixture.ts";
import { enableMapSet } from "immer";
import { discoveryMachine } from "./discovery";

// As the app machine does at start-up.
enableMapSet();

beforeEach(() => {
  vi.stubGlobal("toast", { info() {}, success() {}, warning() {}, error() {} });
  // A failed Phoscon request is logged, not shown.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A network where only Phoscon's discovery service and one gateway answer. */
function network(phosconBody: unknown) {
  const gateway = fakeGateway();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new Request(input, init).url;
    if (url.startsWith(PHOSCON_DISCOVERY_URL)) return Response.json(phosconBody);
    if (url.startsWith("http://192.168.1.10:8080/")) return gateway.plugin.fetch(input, init);
    throw new TypeError("fetch failed");
  };
  return fetch;
}

describe("discovery machine", () => {
  it("finds the gateways Phoscon announces, and tells their bridge ID and name", async () => {
    const fetch = network([
      {
        id: MINIMAL_BRIDGE_ID,
        internalipaddress: "192.168.1.10",
        internalport: 8080,
        name: "Phoscon-GW",
        macaddress: MINIMAL_BRIDGE_ID,
      },
    ]);
    const actor = createActor(discoveryMachine, { input: { fetch } }).start();

    actor.send({ type: "START_SCAN" });
    await waitFor(actor, (s) => s.matches("scanning"));
    const snapshot = await waitFor(actor, (s) => s.matches("idle"), { timeout: 10000 });

    expect([...snapshot.context.results.values()]).toEqual([
      expect.objectContaining({
        id: MINIMAL_BRIDGE_ID,
        name: "Phoscon-GW",
        uris: ["http://192.168.1.10:8080"],
      }),
    ]);
    actor.stop();
  });

  it("still probes the given addresses when Phoscon's service fails", async () => {
    const fetch = network({ not: "a list" });
    const actor = createActor(discoveryMachine, { input: { fetch } }).start();

    actor.send({ type: "START_SCAN", uris: ["http://192.168.1.10:8080"] });
    await waitFor(actor, (s) => s.matches("scanning"));
    const snapshot = await waitFor(actor, (s) => s.matches("idle"), { timeout: 10000 });

    expect(snapshot.context.results.get(MINIMAL_BRIDGE_ID)?.uris).toEqual([
      "http://192.168.1.10:8080",
    ]);
    actor.stop();
  });
});
