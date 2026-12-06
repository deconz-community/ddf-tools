# @deconz-community/cli

## 2.0.0

### Major Changes

- 09cb1f8: **Migrating to 2.0.0.** The CLI now covers the store and the deCONZ gateway through `@deconz-community/api-client`, with one output format and one exit code table for every command. What to change in scripts and CI:
  
  - **Node.js 22** or later is required.
  - **Store authentication**: `--store-token` is gone. Sign in once with `ddf-tools auth login --store` (the token is saved in `config.json`), or set `DDF_STORE_TOKEN` (with `DDF_STORE_URL` for another store) in CI.
  - **Signing keys**: `bundle --private-key <key>` is gone; pipe the keys in instead: `echo "$PRIVATE_KEY" | ddf-tools bundle … --private-key-stdin`.
  - **Uploads**: `upload` and `bulk upload` are removed; use `ddf-tools store bundle upload <paths…>`, which takes files and directories and gives one result per file. `bundle --upload` still works.
  - **Renamed options**: `bundle --store-bundle-status <status>` is now `--state <alpha|beta|stable>`; `bundle --output <path>` is now `--out-dir <path>` (`-o` is unchanged).
  - **Output**: `--output <human|json>` (or `--json`) selects the output format of every command, then `DDF_OUTPUT`, then the `output` setting. Data goes to stdout; in JSON, any failure is one `{ "error": { kind, code, message, hint } }` line on stderr.
  - **Exit codes**, for every command:
  
    | Code | Meaning                                                                 |
    | ---- | ----------------------------------------------------------------------- |
    | 0    | Success                                                                 |
    | 1    | Generic failure                                                         |
    | 2    | Usage: bad flags, validation, `--read-only`                             |
    | 3    | Authentication (a hint names `auth login` or `auth login --store`)      |
    | 4    | Not found                                                               |
    | 5    | Network or timeout                                                      |
    | 6    | Partial success                                                         |
    | 7    | `watch --until`: the condition was not met before `--timeout`/`--count` |
  
    `validate`, `bundle` and `bulk uuid` no longer exit 0 on failure.
  
  A removed command or option exits 2 with a hint that names its replacement.
  
  New in 2.0.0: the `store` group (bundles, store accounts, DDF UUIDs, `store api`; `auth login --store` issues the store token), the `gateway` group (alias `gw`: every endpoint of the deCONZ REST API, `gateway api`, `gateway ddf upload`), `auth` for gateway profiles and store accounts, `settings`, `watch` with `--until`, `--read-only`, `--help --json`, and the `ddf-tools`, `ddf-tools-store` and `ddf-tools-gateway` agent skills, installed from this repository.
- 71cb720: Add agent skills for the CLI, published from the repository rather than in the npm package: `ddf-tools` (DDF files, store accounts, gateway profiles, settings), `ddf-tools-store` (everything under `store`) and `ddf-tools-gateway` (everything under `gateway`). Install them in Claude Code with `/plugin marketplace add deconz-community/ddf-tools` then `/plugin install ddf-tools@ddf-tools`, or in other agents with `npx skills add deconz-community/ddf-tools`. Each skill names the oldest CLI it needs in `metadata.min-cli-version`, so the agent can offer an update after `ddf-tools --version`.
- ccc32fd: Move to `@deconz-community/api-client`: `bundle --upload` and `bulk uuid` talk to the store through `@deconz-community/api-client/store`, which replaces `@deconz-community/store-api-client`. Store errors are `ApiError`s.
- 07c7b05: `auth` now manages gateway profiles by default; `--store` keeps managing store accounts. A gateway profile is identified by the gateway's bridge ID, named after the gateway (or `--name`), and saved in `config.json` (mode 0600) with its URL and API key; the default gateway profile is independent of the default store account.
  
  `auth login` without `--url` searches on a terminal (SSDP for about 3 s, then the usual local addresses, and the Phoscon discovery service only with `--phoscon`) and lets you choose; without a terminal, `--url` is required. The API key comes from `--api-key-stdin`, else the Phoscon password (`--password-stdin` or asked), else by unlocking the gateway in Phoscon (“Authenticate app”) while the CLI retries every 2 s for 60 s; it is named `ddf-tools#<hostname>`. Logging in again to the same gateway updates its profile. `auth list` works offline, `auth status` diagnoses every gateway (`ok`, `invalid_api_key`, `bridge_id_mismatch`, `unreachable`) with its versions and fails only when the default one does, `auth switch -g <profile>` changes the default, `auth logout` revokes the key on the gateway before removing the profile (`--local-only` to skip), and `auth token` prints the key. No secret is accepted as an argument.
  
  The new global `-g, --gateway <profile>` flag, then `DDF_GATEWAY_URL` with `DDF_GATEWAY_API_KEY` (both or neither), then `DDF_GATEWAY`, then the default profile select the gateway. The environment is never written to `config.json`. `auth` without `--store` no longer asks for `--store`.
- 7260b34: Add `auth --store` to manage store accounts, one per store URL with a default one, saved in `config.json` (mode 0600). `auth login --store` asks for an email and a password on a terminal, creates a store token named `ddf-tools CLI on <hostname>`, closes the session and keeps only the token; `--token-stdin` imports an existing token without a terminal, and `--url` (or `DDF_STORE_URL`) picks the store. `auth list --store` works offline, `auth status --store` checks every account online and fails only when the default one is invalid, and `auth switch`, `auth logout` (local only, with the token to revoke in the web interface) and `auth token --store` complete the set. No secret is accepted as an argument. `DDF_STORE_URL` and `DDF_STORE_TOKEN` are enough in CI and win over the saved account; `--read-only` refuses `auth login` and `auth logout`.
  
  The `store` group now sends the store token when one is known (`DDF_STORE_TOKEN`, then the saved account) and generates the authenticated commands: `store bundle sign|deprecate|download`, `store account get|update` and `store uuid generate`. Secret fields such as `private_key` are read only from stdin (`--private-key-stdin`), never from `--body`, and masked in every output unless `--show-secrets`. Destructive commands (`store bundle deprecate`, also through `store api`) ask for confirmation on a terminal and need `--yes` otherwise. `store bundle download` saves the file under the store's name, or `--out-file <path|->`, and never writes binary data to a terminal. The default store URL now also falls back to the default store account. `bundle --upload` and `bulk uuid` find their token in `DDF_STORE_TOKEN` or the saved account, and call the store anonymously when none is known.
- c470d2d: Add the `gateway` group (alias `gw`), generated from `@deconz-community/api-client/gateway`: one module per client module (`config`, `light`, `sensor`, `group`, `scene`, `device`, `ddf`, `alarm-system`, `rule`, `schedule`, `resourcelink`, `touchlink`, `userparameter`, `capabilities`, `info`), each endpoint as `gateway <module> <key in kebab-case>` (`gw light set-state Salon --on --bri 128`). Endpoints `auth` handles (API keys, challenge, file upload) are left out. Path parameters are positionals, query parameters and scalar body fields are flags, and `--body <json|@file|->` takes the body, flags merged on top; an endpoint whose whole body is a list (thermostat schedule) or any JSON value (user parameter) takes it from `--body`. The gateway comes from `-g, --gateway <profile>` anywhere after `gateway`, then `DDF_GATEWAY_URL` + `DDF_GATEWAY_API_KEY`, `DDF_GATEWAY` and the default profile; without one, the command exits 3 with the `auth login` hint.
  
  Resources are given by id, exact `uniqueid`, exact name (case-insensitive) or a part of a single name; several matches exit 2 with the candidates (`candidates` in the JSON error), none exits 4, a destructive command refuses part of a name, and a device is given by its `uniqueid`. Destructive commands, `--yes`, secrets read from stdin, `--read-only`, `--output` and the exit codes work as in `store`; a refused key exits 3, a missing resource 4 (also when the gateway answers 200), an unreachable gateway 5 and a partial success 6, with what was applied in the hint. `gateway ddf upload <files…>` uploads bundles with one result per file, and `gateway api` reaches a raw path (after `/api/<key>`, which is added) or a named endpoint, always printing JSON, with `--raw` for the response before normalization.
  
  In generated groups, two parameters with the same flag keep it for the first one, a hand-written command can replace an endpoint of another name, and lists keyed by id are shown as tables in human output.
- 8fbe3a6: Add `gateway <module> watch [ids…]` on `light`, `sensor`, `group` and `alarm-system`: it prints a snapshot of the resources (the whole module without ids), then each event about them; a group's `scene-called` events show in `group watch`. Ids are resolved like the other commands (ambiguous name: exit 2), `--device <mac>` (on `light` and `sensor`) follows every resource of one physical device, and `--event added,changed,deleted,scene-called` filters by kind. `--json` prints NDJSON: one `{"type":"snapshot"}` line per resource, then each event as the gateway sends it, or with `--merged` the whole resource after each event (`{"type":"resource"}`); `human` prints one line per change with the time, the name and the old value. `gateway watch` prints the raw stream of the whole gateway without a snapshot, unrecognized messages included (`{"type":"unvalidated","raw":…}`).
  
  A watch stops with exit 0 at `--timeout <duration>` (`500ms`, `60s`, `5m`, `1h`, a bare number is seconds), after `--count <n>` events or on Ctrl-C. When the websocket closes it exits 5 with a hint to run it again; with `--reconnect` it reconnects (waiting 1s, then twice as long each time up to 30s, back to 1s once events flow) and prints the snapshot again with `"resync": true`. A websocket that cannot be opened exits 5 with a hint naming `--websocket-url`. The websocket URL is `--websocket-url` > `DDF_GATEWAY_WEBSOCKET_URL` > the profile's > deduced (`wss://` and `websocketport_wss` for an `https` gateway, otherwise `ws://` and `websocketport`), and `auth login --websocket-url` saves it in the profile. Watching is allowed with `--read-only`.
- 5f30c4a: `validate`, `bundle` (including `--upload`) and `bulk uuid` now follow the exit code table of the other commands, and no failure exits 0 any more. A command-line problem exits 2 (a missing path, a directory without input files, an unknown `--state` or `--file-modified-method`, `bundle` without `--upload` or `-o`, no generic directory, more than 100 files for `bulk uuid`). A problem with the files exits 1 (invalid DDFs or JSON for `validate`, a DDF that cannot be bundled, a file that cannot be written). From the store, a 401 or 403 exits 3 with a hint that names `auth login --store`, a 404 exits 4, and a network error or timeout exits 5. `bundle --upload` exits like `store bundle upload`: 6 when only some bundles are uploaded, 1 when none is. `bulk uuid` exits 6 when some files are invalid JSON and the others got their UUID.
  
  In JSON (`--json`, `--output json`, `DDF_OUTPUT=json` or the `output` setting), these commands write any failure to stderr as one `{ "error": { kind, code, message, hint } }` line, and their result to stdout: `validate` prints `{ validator, checked, skipped, errors }`, `bundle` prints `{ bundles: [{ source, name, hash, validation, path? }], results? }` (with `results` as in `store bundle upload`), and `bulk uuid` prints `{ updated, skipped, invalid }`. The result is printed even when some files fail.
  
  In human output, data goes to stdout (written bundles, upload URLs, updated files, the `validate` summary), and spinners, warnings and per-file failures go to stderr. Spinners only animate on a terminal, and colors are only used on a terminal without `NO_COLOR`. Validation errors found by `bundle` are still embedded in the bundle and do not fail the command.
- 614c921: Remove the commands and options that 2.0.0 replaces. Each one is hidden from `--help` and `--help --json`, and using it exits 2 with a message and a `hint` that give its replacement, without any network call:
  
  - `--store-token` is removed from `bundle` and `bulk uuid`: sign in with `ddf-tools auth login --store`, or set `DDF_STORE_TOKEN` (with `DDF_STORE_URL`) in CI. The token now comes only from `DDF_STORE_TOKEN` or the saved store account.
  - `upload` and `bulk upload` are removed: use `ddf-tools store bundle upload <paths…>`, which takes files and directories. `bulk` now has only `uuid`.
  - `bundle --store-bundle-status <status>` is renamed `--state <alpha|beta|stable>` (default `alpha`, like `store bundle upload`).
  - `bundle --private-key <key>` is replaced by `--private-key-stdin`, which reads the keys from stdin: a secret is never given as an argument.
  - `bundle -o, --output <path>` is renamed `-o, --out-dir <path>`; `-o` is unchanged.
  - `--output <human|json>` is now the output format everywhere, `bundle` included: the flag wins, then `DDF_OUTPUT`, then the `output` setting, then `human`.
  - The CLI needs Node.js 22 or newer.
- 000a5ab: Add the `ddf-tools-gateway` agent skill, next to `ddf-tools` and `ddf-tools-store` in the same plugin: it teaches an agent to drive a deCONZ gateway with `ddf-tools gateway` (checking the CLI and the gateway profile, discovering commands from `gateway --help --json`, exit codes, resource names, `--yes`, `--read-only` and the `gateway api` escape hatch), with a reference on deCONZ concepts. The `ddf-tools` skill now covers gateway profiles under `auth` and points to it.
- 1bcc56b: Add `store bundle upload <paths…>`, which publishes `.ddb` files and every `.ddb` of a directory (walked recursively, sorted) at `--state alpha|beta|stable` (default `alpha`). It uses the store and token resolved like the other `store` commands (`-s`, `DDF_STORE_URL`, `DDF_STORE_TOKEN`, the saved account) and takes no `--store-token`. Each file gets its own result, and a file the store refuses (`bundle_hash_already_exists`…) does not stop the others: `--json` prints `{ "results": [{ file, success: true, id, url } | { file, success: false, error: { code, message } }] }`, and human output writes one line per uploaded file on stdout and one per failure on stderr. It exits 0 when every file is uploaded, 6 when only some are, 1 when none is; 3 when the store refuses the token, with the `auth login --store` hint; 5 when the store cannot be reached; 2 under `--read-only`. It replaces `upload` and `bulk upload`, which are removed in 2.0.0. `bundle --upload` now sends its bundles through the same code, with unchanged flags, output and exit codes.
  
  In generated command groups, a hand-written command now replaces the generated command of the same path, in the command tree and in the `--help --json` catalogue.
- e0ef12c: Add the `store` group, generated from `@deconz-community/api-client/store`: `store bundle search|get|versions`, `store user get|find` and `store health get` work without an account, and `store api` reaches any endpoint (raw path or named endpoint, JSON output, `--raw`). `-s, --store-url` picks the store anywhere after `store`, otherwise `DDF_STORE_URL`, otherwise `https://ddf.cryonet.io`; `bundle` and `bulk uuid` also accept `-s` and `DDF_STORE_URL`.
  
  New output foundation: `--output <human|json>` and `--json` (the flag closest to the command wins, then `DDF_OUTPUT`, then `settings`, then `human`), stdout reserved for data, the exit code table, and a `{ "error": { kind, code, message, hint } }` error on stderr in JSON for the `store` and `settings` commands. `settings get|set|list` saves settings in `config.json` (`DDF_TOOLS_CONFIG_DIR`, otherwise XDG or `%APPDATA%`). `--help --json` describes the CLI at every level. `--read-only` or `DDF_READ_ONLY=1` refuses every remote write (non-`GET` `store api` calls, `bundle --upload`, `bulk uuid`) with exit code 2.
- 25e00e7: Add `--until <expr>` to every `watch` command, `gateway watch` included: the watch stops at the first event that meets the condition, which is the last line printed, with exit code 0 (`gw sensor watch "Kitchen switch" --until "state.buttonevent=1002|2002" --timeout 60s`). A condition is `path[operator value]`: a dotted path into the event as received (`e`, `r`, `id`, `state.buttonevent`; a number indexes an array), then `=`, `!=`, `<`, `<=`, `>` or `>=` (the last four on numbers only), or the path alone to test that the field is present. `a|b` matches either value, `\|` and `\,` are a literal `|` and `,`, and a repeated `--until` requires every condition on the same event. A value is a number, `true`/`false` or `null` as written, otherwise text, and matches only a field of the same type, except that a number also matches the same text (`id=5` matches the `"id": "5"` deCONZ sends). Snapshots, the resource printed by `--merged` and the events the filters leave out are never tested; `--count` counts the event that meets the condition, and `--until` wins when both stop on it.
  
  New exit code 7: `--timeout` or `--count` came before the condition, with `{ "error": { "kind": "until-not-met", … } }` on stderr and a hint that mentions a possible loss of events after a reconnection. A malformed condition exits 2 before connecting, with the grammar in the hint; on `<module> watch`, a path the module's events do not have gets a warning on stderr. `ddf-tools --help` lists the exit codes, 0 to 7.

### Minor Changes

- 9a3dc7c: Add `--dry`: a command prints the HTTP request it would send (method, URL, headers, body) instead of sending it, then stops. When the command needs that request's response to go on, a warning says only the first request is shown (`complete: false` in JSON). Secrets are redacted in this output.
- a475523: API keys and tokens are now replaced with `<redacted>` in errors and warnings: the gateway's API key was visible in the URLs they quote. `--show-secrets`, now accepted by every command, prints them as they are, in errors, warnings and the `--dry` output.
- f1807a7: Warnings are yellow on a terminal. A response that does not match its schema now points to the new `--verbose` flag (also `DDF_VERBOSE=1`), which lists each difference with the path of the property, such as `1.nwkaddress: Unrecognized key`.

### Patch Changes

- 09cb1f8: `ddf-tools --help | head` and other commands piped to a reader that stops early now exit quietly instead of crashing with an `EPIPE` error.
- adbf4be: `ddf-tools` starts more than twice as fast: `ddf-tools --help` went from 1.2 s to 0.45 s on a Raspberry Pi 4. Every dependency now ships in the bundle, so installing the CLI no longer pulls any package. Node also keeps the compiled code on disk to reuse it on later runs.

## 1.22.1

### Patch Changes

- 7902986: Update dependencies to their latest versions

## 1.22.0

### Minor Changes

- 77b4179: Publish the typed store API client and route CLI uploads through the new store API.

### Patch Changes

- Updated dependencies [4b23ec5]
- Updated dependencies [77b4179]
  - @deconz-community/store-api-client@0.1.0

## 1.21.0

### Minor Changes

- a82b9ea: Update many dep to latest version

### Patch Changes

- Updated dependencies [38d1c9d]
- Updated dependencies [b7acd10]
- Updated dependencies [38d1c9d]
- Updated dependencies [721386d]
  - @deconz-community/ddf-validator@2.37.0
  - @deconz-community/ddf-bundler@0.35.0

## 1.20.0

### Minor Changes

- b47a2cb: Made bundler faster
- 6b9ce3d: Update many dep to latest version

### Patch Changes

- Updated dependencies [6b9ce3d]
  - @deconz-community/ddf-validator@2.36.0
  - @deconz-community/ddf-bundler@0.34.0

## 1.19.0

### Minor Changes

- ce24356: Update many dep to latest version

### Patch Changes

- Updated dependencies [ce24356]
  - @deconz-community/ddf-validator@2.34.0
  - @deconz-community/ddf-bundler@0.33.0

## 1.18.1

### Patch Changes

- d5a4d5c: Fix deployment
- Updated dependencies [d5a4d5c]
- Updated dependencies [2d137d6]
  - @deconz-community/ddf-bundler@0.32.1
  - @deconz-community/ddf-validator@2.33.1

## 1.18.0

### Minor Changes

- 156be49: Update dependencies
- f210c3c: Update deps
- 8277393: Update deps

### Patch Changes

- Updated dependencies [f210c3c]
- Updated dependencies [156be49]
- Updated dependencies [156be49]
- Updated dependencies [b10b38c]
- Updated dependencies [e7929b8]
- Updated dependencies [f210c3c]
- Updated dependencies [8277393]
  - @deconz-community/ddf-bundler@0.32.0
  - @deconz-community/ddf-validator@2.33.0

## 1.17.0

### Minor Changes

- cafc422: Update deps

### Patch Changes

- Updated dependencies [cafc422]
  - @deconz-community/ddf-validator@2.32.0
  - @deconz-community/ddf-bundler@0.31.0

## 1.16.2

### Patch Changes

- Updated dependencies [0cf0685]
- Updated dependencies [3025839]
- Updated dependencies [0cf0685]
  - @deconz-community/ddf-bundler@0.30.0

## 1.16.1

### Patch Changes

- 787d3fa: Update dependencies
- Updated dependencies [787d3fa]
  - @deconz-community/ddf-validator@2.31.1
  - @deconz-community/ddf-bundler@0.29.1

## 1.16.0

### Minor Changes

- c3f7666: Change bundle extension to .ddb

### Patch Changes

- d65998c: Update deps
- Updated dependencies [c3f7666]
- Updated dependencies [d65998c]
  - @deconz-community/ddf-validator@2.31.0
  - @deconz-community/ddf-bundler@0.29.0

## 1.15.2

### Patch Changes

- 7b6c3d1: Update deps
- Updated dependencies [7b6c3d1]
  - @deconz-community/ddf-validator@2.30.2
  - @deconz-community/ddf-bundler@0.28.1

## 1.15.1

### Patch Changes

- c771904: Update deps
- Updated dependencies [c771904]
- Updated dependencies [c771904]
- Updated dependencies [c771904]
  - @deconz-community/ddf-bundler@0.28.0
  - @deconz-community/ddf-validator@2.30.1

## 1.15.0

### Minor Changes

- 00bc052: Rename some commands

### Patch Changes

- Updated dependencies [00bc052]
  - @deconz-community/ddf-bundler@0.27.1

## 1.14.1

### Patch Changes

- Updated dependencies [4056798]
  - @deconz-community/ddf-bundler@0.27.0

## 1.14.0

### Minor Changes

- 53472c5: Auto detect generic directory

### Patch Changes

- 4449efe: Fix git directory search
- 6458a23: Update deps
- Updated dependencies [dea07d6]
- Updated dependencies [6458a23]
  - @deconz-community/ddf-validator@2.30.0
  - @deconz-community/ddf-bundler@0.26.0

## 1.13.2

### Patch Changes

- Updated dependencies [0df88f3]
  - @deconz-community/ddf-bundler@0.25.0

## 1.13.1

### Patch Changes

- Updated dependencies [44f03b0]
  - @deconz-community/ddf-bundler@0.24.0

## 1.13.0

### Minor Changes

- bb6ec1b: Add more processing logs

## 1.12.2

### Patch Changes

- c8d3b3b: Validate store connection before uploading
- Updated dependencies [c8d3b3b]
  - @deconz-community/ddf-bundler@0.23.0

## 1.12.1

### Patch Changes

- Updated dependencies [130ee4c]
- Updated dependencies [130ee4c]
- Updated dependencies [130ee4c]
- Updated dependencies [6abf6fa]
- Updated dependencies [130ee4c]
- Updated dependencies [130ee4c]
- Updated dependencies [6abf6fa]
  - @deconz-community/ddf-bundler@0.22.0
  - @deconz-community/ddf-validator@2.29.0

## 1.12.0

### Minor Changes

- 4856df4: Add bulk command to add UUIDs to DDF files

## 1.11.1

### Patch Changes

- Updated dependencies [6c6537b]
  - @deconz-community/ddf-bundler@0.21.0

## 1.11.0

### Minor Changes

- 8695f5d: Update buildFromFiles to use cache for sources
- 15bf579: Update deps

### Patch Changes

- Updated dependencies [8695f5d]
- Updated dependencies [15bf579]
  - @deconz-community/ddf-bundler@0.20.0
  - @deconz-community/ddf-validator@2.28.0

## 1.10.0

### Minor Changes

- 6ce07b3: Rework ValidationError schema

### Patch Changes

- Updated dependencies [6ce07b3]
  - @deconz-community/ddf-bundler@0.19.0

## 1.9.4

### Patch Changes

- Updated dependencies [189f8e3]
  - @deconz-community/ddf-validator@2.27.2

## 1.9.3

### Patch Changes

- Updated dependencies [608cb03]
  - @deconz-community/ddf-bundler@0.18.1

## 1.9.2

### Patch Changes

- Updated dependencies [1f37211]
  - @deconz-community/ddf-bundler@0.18.0

## 1.9.1

### Patch Changes

- Updated dependencies [81d4fb9]
- Updated dependencies [795d4b9]
  - @deconz-community/ddf-bundler@0.17.0
  - @deconz-community/ddf-validator@2.27.1

## 1.9.0

### Minor Changes

- b37b4ba: Allow multiple privates keys in the --private-key bundler option

## 1.8.0

### Minor Changes

- 65675dc: Update dependencies

### Patch Changes

- Updated dependencies [65675dc]
  - @deconz-community/ddf-validator@2.27.0
  - @deconz-community/ddf-bundler@0.16.0

## 1.7.0

### Minor Changes

- 78ce760: Upload bundle by batch of 10

### Patch Changes

- Updated dependencies [36cceed]
  - @deconz-community/ddf-validator@2.26.0

## 1.6.1

### Patch Changes

- Updated dependencies [1dc2e49]
- Updated dependencies [1eb62ea]
  - @deconz-community/ddf-validator@2.25.0
  - @deconz-community/ddf-bundler@0.15.1

## 1.6.0

### Minor Changes

- 1b5be06: Removed tag and version options
- 2b94b81: Update deps

### Patch Changes

- Updated dependencies [2b94b81]
  - @deconz-community/ddf-validator@2.24.0
  - @deconz-community/ddf-bundler@0.15.0

## 1.5.2

### Patch Changes

- 99972bf: Disable some logs

## 1.5.1

### Patch Changes

- 6f8ec6c: Skip DDF files present inside generic folder for bundler

## 1.5.0

### Minor Changes

- 52f0ed0: Add bundler command
- a495fb5: Migrate code to typescript
- d4adb19: Add support for the validation for the bundler
- 39d9a6a: Update dependencies
- fc5021c: Add support for uploading bundle to the store

### Patch Changes

- Updated dependencies [52f0ed0]
- Updated dependencies [d4adb19]
- Updated dependencies [39d9a6a]
- Updated dependencies [a495fb5]
  - @deconz-community/ddf-bundler@0.14.0
  - @deconz-community/ddf-validator@2.23.0

## 1.4.0

### Minor Changes

- 42f7b9e: Updated dependencies

### Patch Changes

- Updated dependencies [2e42535]
- Updated dependencies [b90de1f]
- Updated dependencies [42f7b9e]
  - @deconz-community/ddf-bundler@0.13.0
  - @deconz-community/ddf-validator@2.22.0

## 1.3.0

### Minor Changes

- 61e073a: Updated dependencies

### Patch Changes

- Updated dependencies [61e073a]
  - @deconz-community/ddf-bundler@0.12.0
  - @deconz-community/ddf-validator@2.21.0

## 1.2.0

### Minor Changes

- 910f2c4: Add support for ddfvalidate option
- 910f2c4: Add --no-skip option to not skip files with ddfvalidate option

### Patch Changes

- Updated dependencies [71ba19c]
  - @deconz-community/ddf-validator@2.20.0

## 1.1.0

### Minor Changes

- f5fac8a: Retry parsing files

### Patch Changes

- Updated dependencies [f5fac8a]
- Updated dependencies [17ee8d9]
- Updated dependencies [ca2a878]
- Updated dependencies [17ee8d9]
  - @deconz-community/ddf-validator@2.19.0

## 1.0.7

### Patch Changes

- Updated dependencies [ccf18af]
  - @deconz-community/ddf-validator@2.18.0

## 1.0.6

### Patch Changes

- ca01151: [validator] Display error message about invalid JSON file

## 1.0.5

### Patch Changes

- d838cc7: [validator] Filter input file by known schema
- Updated dependencies [d838cc7]
- Updated dependencies [61fbd9c]
- Updated dependencies [fde89a1]
  - @deconz-community/ddf-validator@2.17.0

## 1.0.4

### Patch Changes

- 579b24f: Update display of the validator version

## 1.0.3

### Patch Changes

- eabec09: Display validator version

## 1.0.2

### Patch Changes

- e0f4899: Update errors message display to have one error per line

## 1.0.1

### Patch Changes

- 4d4a11b: Update Readme
- 4d4a11b: Update command help

## 1.0.0

### Major Changes

- b4a2092: Initial version

### Patch Changes

- Updated dependencies [fdb6713]
  - @deconz-community/ddf-validator@2.16.0
