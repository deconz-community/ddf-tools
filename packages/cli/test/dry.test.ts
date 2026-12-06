import { describe, expect, it } from "vite-plus/test";
import { FAKE_API_KEY, fakeNetwork, gatewayAt } from "./gateway-support.js";
import { runCli, type CliRunOptions } from "./support.js";

const gwUrl = "http://192.0.2.10";

/** A fake gateway, and a CLI bound to it, that records every request it gets. */
function setup() {
  const network = fakeNetwork([gatewayAt(gwUrl)]);
  const cli = (args: string[], options: CliRunOptions = {}) =>
    runCli(args, {
      fetch: network.fetch,
      ...options,
      env: { DDF_GATEWAY_URL: gwUrl, DDF_GATEWAY_API_KEY: FAKE_API_KEY, ...options.env },
    });
  return { cli, requests: network.requests };
}

describe("--dry", () => {
  it("prints the request of a command instead of sending it", async () => {
    const { cli, requests } = setup();

    const result = await cli(["gw", "light", "set-state", "1", "--on", "--dry"]);

    expect(result.code, result.stderr).toBe(0);
    expect(requests).toEqual([]);
    expect(result.stdout).toContain(`PUT ${gwUrl}/api/<redacted>/lights/1/state`);
    expect(result.stdout).toContain('"on": true');
    expect(result.stdout).not.toContain(FAKE_API_KEY);
    expect(result.stderr).toBe("");
  });

  it("prints it as JSON, complete when it is the command's only request", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "set-state", "1", "--on", "--dry", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toEqual({
      dry: true,
      complete: true,
      request: {
        method: "PUT",
        url: `${gwUrl}/api/<redacted>/lights/1/state`,
        headers: expect.any(Object),
        body: { json: { on: true } },
      },
    });
  });

  it("stops on a request whose response the command needs, and says so", async () => {
    const { cli, requests } = setup();

    // A name is resolved with the list of lights first.
    const result = await cli(["gw", "light", "set-state", "Some light", "--on", "--dry", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(requests).toEqual([]);
    expect(result.json()).toMatchObject({
      complete: false,
      request: { method: "GET", url: `${gwUrl}/api/<redacted>/lights` },
    });
    expect(result.stderr).toContain("only the first request");
  });

  it("passes read-only mode and needs no confirmation", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "delete", "1", "--dry", "--read-only"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain(`DELETE ${gwUrl}/api/<redacted>/lights/1`);
  });

  it("redacts a store token, also in a raw api call", async () => {
    const fetch = (async () => {
      throw new Error("sent");
    }) as typeof globalThis.fetch;

    const result = await runCli(
      ["store", "api", "POST", "/v1/ddf-uuids", "--body", '{"count":1}', "--dry"],
      { fetch, env: { DDF_STORE_URL: "http://store.test", DDF_STORE_TOKEN: "very-secret-token" } },
    );

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain("POST http://store.test/v1/ddf-uuids");
    expect(result.stdout).toContain("authorization: Bearer <redacted>");
    expect(result.stdout).not.toContain("very-secret-token");
  });

  it("prints the config file a local command would write, without writing it", async () => {
    const result = await runCli(["settings", "set", "output", "json", "--dry"]);
    const list = await runCli(["settings", "list", "--json"], {
      env: { DDF_TOOLS_CONFIG_DIR: result.configDir },
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/^Would write .*config\.json\n$/);
    expect(list.json()).toEqual({});
  });

  it("prints the secrets with --show-secrets", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "get", "1", "--dry", "--show-secrets"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain(`GET ${gwUrl}/api/${FAKE_API_KEY}/lights/1`);
  });
});
