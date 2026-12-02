# @deconz-community/api-client

Typed clients for the DDF store and deCONZ gateway APIs.

## Recording gateway fixtures

The gateway tests run against a fake `deconz-rest-plugin` (`test/support/gateway/`, never published), whose initial state is a fixture recorded on a real gateway. `record-fixtures` records it. It is a maintainer tool, not run in CI.

```sh
read -rs DDF_KEY
printf '%s' "$DDF_KEY" | pnpm --dir packages/api-client run record-fixtures -- --url http://<ip>:<port> --api-key-stdin
unset DDF_KEY
```

- It only sends `GET` requests: `GET /api/config` without a key, then the config and every resource (lights, sensors, groups and the scenes of each group, devices, DDF descriptors, alarm systems, rules, schedules, resource links, user parameters, capabilities, time zones), with `Accept: application/vnd.ddel.v1.1`. Then it records websocket events for `--events-duration` seconds (180 by default, `0` to skip). Trigger a few events during that time (switch a light, press a button, open a door sensor, recall a scene).
- The API key is read from stdin only. Passing it as an argument is refused.
- The output is anonymized before it is written, the same way on every run: bridge ID, MACs, IPs, API keys, whitelist user names, `uniqueid`s (the manufacturer prefix is kept), the daylight sensor location and the Wi-Fi name. Resource names are kept, so check them before committing.
- It writes `meta.json` (firmware and plugin versions, `Accept` header, paths the gateway did not have), `resources.json` and `events.json` to `test/support/fixtures/gateway/` (`--out <dir>` to change it). `--websocket-url <url>` overrides the websocket URL deduced from `--url` and `/config`.
- Record again when the `lib/deconz-rest-plugin` submodule moves to a new version.

Requires Node.js 22.18 or later, which runs the TypeScript script directly.
