# @deconz-community/api-client

Typed clients for the DDF store and deCONZ gateway APIs.

## Gateway

`@deconz-community/api-client/gateway` runs on Node.js 22 and later and in browsers (`fetch`, `WebSocket`, `crypto.subtle`). `@deconz-community/api-client/gateway/node` adds SSDP discovery, which needs Node.

```ts
import { createApiKey, createGatewayClient, light } from "@deconz-community/api-client/gateway";

const gw = createGatewayClient({ baseUrl: "http://192.168.1.10:80" });
gw.setOptions({ apiKey: await createApiKey(gw, { devicetype: "my-app#host" }) });

await gw.request(light.setState, { id: "2", on: true }); // { on: true }
for await (const message of gw.events()) if (message.valid) console.log(message.event);
```

- Endpoints are grouped in modules (`config`, `light`, `sensor`, `group`, `scene`, `rule`, `schedule`, `resourcelink`, `device`, `ddf`, `alarmSystem`, `touchlink`, `userparameter`, `capabilities`, `info`), each checked against the `deconz-rest-plugin` commit named in its header. Every endpoint names the plugin function it mirrors.
- Hue-style answers are normalized: the successes of a write are merged into one object, keyed relative to the request (`{ on: true }`). Pass `{ raw: true }` as the third argument of `request` for the body as received.
- Failures throw an `ApiError` (ADR 0001). A gateway error has `kind: "deconz"`, a `code` from `DECONZ_ERROR_CODES` (`resource_not_available`…), and the error's `type`, `address` and `description` in `details`, also when the Hue or Echo mode turned the status into a 200. A write that partly failed throws too, with the applied changes in `error.partial`.
- A response field the schemas do not know is kept, and reported to `onResponseMismatch` (a `console.warn` by default).
- `findGateway({ uris, apiKey, bridgeId })` diagnoses a gateway without throwing: `ok`, `invalid_api_key`, `bridge_id_mismatch` or `unreachable`.
- `discoverPhoscon()` asks the Phoscon service which gateways run behind your public address; `discoverSsdp()` (from `/gateway/node`) searches the LAN.
- `uploadBundles(gw, files)` uploads DDF bundles one request per file and returns one result per file (`success`, then `id` or `error.code`), without throwing for a refused file. `ddf.getBundle` returns the bundle as a `Blob`.
- `device` (the plugin's « unstable » API) names a device by its uniqueid (`00:11:22:33:44:55:66:77`). Arming or disarming an alarm system requires `code0`.
- `gw.events()` connects to `websocketUrl` when given, otherwise to `wss://` and `websocketport_wss` for an `https` base URL, `ws://` and `websocketport` otherwise. It does not reconnect: the iteration ends when the connection closes.

## Gateway tests

- `test/gateway-conformance.test.ts` parses the dispatch conditions of the `lib/deconz-rest-plugin` submodule and fails when an endpoint has no matching route, or when a route is neither covered nor listed in `test/support/gateway/route-lists.ts`, the documented exclusions.
- `test/gateway-smoke.test.ts` reads a real gateway when `DDF_TEST_GATEWAY_URL` and `DDF_TEST_GATEWAY_API_KEY` are set, and checks every body against the endpoint schemas. It only sends `GET` requests and is skipped otherwise.

## Recording gateway fixtures

The gateway tests run against a fake `deconz-rest-plugin` (`test/support/gateway/`, never published), whose initial state is a fixture recorded on a real gateway. `record-fixtures` records it. It is a maintainer tool, not run in CI.

```sh
read -rs DDF_KEY
printf '%s' "$DDF_KEY" | pnpm --dir packages/api-client run record-fixtures -- --url http://<ip>:<port> --api-key-stdin
unset DDF_KEY
```

- It only sends `GET` requests: `GET /api/config` without a key, then the config and every resource (lights, sensors, groups, the scenes of each group and each of those scenes, devices, DDF descriptors, alarm systems, rules, schedules, resource links, user parameters, capabilities, time zones), with `Accept: application/vnd.ddel.v1.1`. Then it records websocket events for `--events-duration` seconds (180 by default, `0` to skip). Trigger a few events during that time (switch a light, press a button, open a door sensor, recall a scene).
- The API key is read from stdin only. Passing it as an argument is refused.
- The output is anonymized before it is written, the same way on every run: bridge ID, MACs, IPs, API keys, whitelist user names, `uniqueid`s (manufacturer prefix included), the daylight sensor location, the Wi-Fi name, the gateway name, UUID and Zigbee PAN ID. Resource names are kept, so check them before committing.
- It writes `meta.json` (firmware and plugin versions, `Accept` header, paths the gateway did not have), `resources.json` and `events.json` to `test/support/fixtures/gateway/` (`--out <dir>` to change it). `--websocket-url <url>` overrides the websocket URL deduced from `--url` and `/config`.
- Record again when the `lib/deconz-rest-plugin` submodule moves to a new version.

Requires Node.js 22.18 or later, which runs the TypeScript script directly.
