import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fakeGateway } from "../../api-client/test/support/gateway/client.ts";
import { FAKE_API_KEY } from "../../api-client/test/support/gateway/fake-plugin.ts";
import {
  MINIMAL_BRIDGE_ID,
  minimalFixture,
} from "../../api-client/test/support/gateway/minimal-fixture.ts";
import type { KeyRoutesOptions } from "../../api-client/test/support/gateway/routes.ts";
import { runCli, type CliRunOptions } from "./support.js";

export { FAKE_API_KEY, MINIMAL_BRIDGE_ID };

/** A fake gateway with its own bridge ID and name, served at `url`. */
export function gatewayAt(
  url: string,
  options: { bridgeId?: string; name?: string; keys?: KeyRoutesOptions } = {},
) {
  const fixture = minimalFixture();
  const config = fixture.resources["/config"] as Record<string, unknown>;
  if (options.bridgeId) {
    fixture.basicConfig.bridgeid = options.bridgeId;
    config.bridgeid = options.bridgeId;
  }
  if (options.name) {
    fixture.basicConfig.name = options.name;
    config.name = options.name;
  }
  const gateway = fakeGateway({ fixture, keys: options.keys });
  return { url, ...gateway, bridgeId: String(fixture.basicConfig.bridgeid) };
}

export type FakeGatewayAt = ReturnType<typeof gatewayAt>;

/**
 * A network made of fake gateways, one per origin, and optional extra routes
 * (`https://phoscon.de/discover`…). Anything else is unreachable.
 */
export function fakeNetwork(
  gateways: FakeGatewayAt[],
  extra: Record<string, (request: Request) => Response | Promise<Response>> = {},
) {
  const requests: Request[] = [];
  const fetch = (async (input, init) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const url = new URL(request.url);
    const route = extra[`${url.origin}${url.pathname}`];
    if (route) return route(request);
    const gateway = gateways.find((candidate) => new URL(candidate.url).origin === url.origin);
    if (!gateway) throw new TypeError(`fetch failed: ${url.origin} is unreachable`);
    return gateway.plugin.fetch(request);
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

/** A config directory and a CLI bound to it and to `fetch`. */
export async function gatewaySetup(fetch: typeof globalThis.fetch) {
  const configDir = await mkdtemp(join(tmpdir(), "ddf-cli-gateway-"));
  const cli = (args: string[], options: CliRunOptions = {}) =>
    runCli(args, { fetch, ...options, env: { DDF_TOOLS_CONFIG_DIR: configDir, ...options.env } });
  const config = async () =>
    JSON.parse(await readFile(join(configDir, "config.json"), "utf8")) as {
      gateway?: { default?: string; profiles: Record<string, Record<string, unknown>> };
      store?: { default?: string };
    };
  const configText = () => readFile(join(configDir, "config.json"), "utf8");
  const configMode = async () => (await stat(join(configDir, "config.json"))).mode & 0o777;
  return {
    configDir,
    cli,
    config,
    configText,
    configMode,
    isWindows: process.platform === "win32",
  };
}
