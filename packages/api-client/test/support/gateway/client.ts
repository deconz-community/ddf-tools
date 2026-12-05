import {
  createGatewayClient,
  type GatewayClientOptions,
  type ResponseMismatch,
} from "../../../src/gateway/index.js";
import { createFakePlugin, FAKE_API_KEY, type FakePluginOptions } from "./fake-plugin.ts";
import { minimalFixture } from "./minimal-fixture.ts";
import { apiKeyRoutes, gatewayRoutes, type KeyRoutesOptions } from "./routes.ts";
import { extraPublicRoutes, extraRoutes } from "./extra-routes.ts";
import { sceneRoutes } from "./scene-routes.ts";
import { automationRoutes } from "./rule-routes.ts";

export const gatewayUrl = "http://gateway.test";

export interface FakeGatewayOptions extends Partial<FakePluginOptions> {
  client?: Partial<GatewayClientOptions>;
  keys?: KeyRoutesOptions;
}

/**
 * A fake plugin serving the fixture with the routes of the gateway modules,
 * and a client wired to it with `FAKE_API_KEY`.
 */
export function fakeGateway(options: FakeGatewayOptions = {}) {
  const keys = apiKeyRoutes(options.keys);
  const plugin = createFakePlugin({
    fixture: options.fixture ?? minimalFixture(),
    mode: options.mode,
    apiKeys: options.apiKeys,
    routes: [
      ...(options.routes ?? []),
      ...gatewayRoutes(),
      ...sceneRoutes(),
      ...automationRoutes(),
      ...extraRoutes(),
    ],
    publicRoutes: [...(options.publicRoutes ?? []), ...keys.routes, ...extraPublicRoutes()],
  });
  // Collected rather than printed: tests that care read them.
  const mismatches: ResponseMismatch[] = [];
  const client = createGatewayClient({
    baseUrl: gatewayUrl,
    apiKey: FAKE_API_KEY,
    fetch: plugin.fetch,
    WebSocket: plugin.WebSocket,
    onResponseMismatch: (mismatch) => mismatches.push(mismatch),
    ...options.client,
  });
  return { plugin, client, mismatches, unlock: () => keys.unlock() };
}
