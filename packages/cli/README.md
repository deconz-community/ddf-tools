# Command line tool

A command line tool for working with DDFs.

## Installation

Requires Node.js 22 or newer.

```bash
npm install -g @deconz-community/cli
```

Agent skills teach coding agents to use this CLI: see [Agent skills](../../README.md#agent-skills).

## Usage

## With install

```bash
ddf-tools --help
```

## Without install (run slower)

```bash
npx @deconz-community/cli --help
```

## From the source

```bash
pnpm preview --help
```

### Help

You can see the help by running:

```bash
ddf-tools --help
```

### Commands

#### Validate

The validate command will validate the DDFs in the given directory.
Make sure both the DDF and the Generics files are present in the directory.
You can use the flag `--no-skip` to validate the DDFs with option ddfvalidate set to false.

```bash
ddf-tools validate --help
ddf-tools validate --directory /path/to/ddf
```

It exits 0 when every file is valid, 1 when a file is invalid (bad JSON, or rejected by the
validator), and 2 when the directory is missing or holds no JSON file. Files with an unknown
schema, or with `ddfvalidate: false`, are skipped. `--json` prints, also when files are invalid:

```json
{
  "validator": "2.38.1",
  "checked": 32,
  "skipped": [{ "file": "…", "reason": "unknown_schema" }],
  "errors": [{ "file": "…", "message": "…" }]
}
```

#### Bundle

The bundle command will bundle the DDFs from the given json DDF source file.
Make sure the DDFs are valid before bundling them.

```bash
ddf-tools bundle --help
ddf-tools bundle -o ./output/ devices/ikea/starkvind_air_purifier.json
ddf-tools bundle -o ./output/ devices/
ddf-tools bundle --upload --state beta devices/
```

Written bundles and upload URLs go to stdout, one line each; progress, warnings and per-file
upload failures go to stderr. Validation errors do not fail the command: they are embedded in the
bundle, with a warning.

Exit codes: 0 when every bundle is built (and written or uploaded); 1 when a DDF cannot be
bundled or written, or when the store refuses every bundle; 2 for usage errors (neither `--upload`
nor `-o`, a missing path, an unknown state or method, no generic directory, `--read-only` with
`--upload`); 3, 4 or 5 when the store refuses the token, is not found or cannot be reached; 6 when
the store takes only some of the bundles. `--upload` reports each bundle like `store bundle upload`.

`--output json` or `--json` turns on JSON output, as everywhere (also `DDF_OUTPUT=json` and the
`output` setting). It prints
`{ "bundles": [{ source, name, hash, validation, path? }], "results"?: [...] }`, where `validation`
is `success`, `error` or `skipped` (`--no-validate`), `path` is set with `-o`, and `results` is the
per-file upload result of `store bundle upload`, with `--upload` only.

##### Argument <path> (required)

The path to the json DDF source file or a directory containing the json DDF source files.
If a directory is provided, all json files in the directory will be bundled.

##### -g, --generic <path>

The directory where all generic files are located.
If not provided, the bundler will look for the generic directory in parent directories.

##### -o, --out-dir <path>

The directory where the bundled DDFs will be saved.
Defaults to the DDF directory.

##### --no-validate

Skip the validation of the DDFs.

##### --private-key-stdin

Reads the private keys to sign the DDFs with from stdin (hex, separated by commas or whitespace),
for example `echo "$PRIVATE_KEY" | ddf-tools bundle <path> --upload --private-key-stdin`. A secret is
never given as an argument: `--private-key <key>` was removed in 2.0.0.

##### --upload

Upload the DDFs to the DDF server, like `store bundle upload`. The store token comes from
`DDF_STORE_TOKEN`, else the store account saved by `ddf-tools auth login --store`; without one, the
bundles are uploaded anonymously and the store refuses them (exit code 3).

##### -s, --store-url <url>

The url of the DDF server to upload the DDFs to. Defaults to `DDF_STORE_URL`, then the default store account (`auth login --store`), then the global DDF server at https://ddf.cryonet.io.

##### --read-only

Refuse `--upload` (also `DDF_READ_ONLY=1`).

##### --state <state>

The state to upload the bundles at: `alpha`, `beta` or `stable` (default: `alpha`). Beta and
stable need a contributor account.

##### --file-modified-method <method>

Method to use to get the last modified date of the files (gitlog, mtime, ctime) (default: "gitlog")

##### --debug

Enable debug mode.

#### Store uploads

To publish bundles that are already built, use `store bundle upload` (see [Store](#store)):

```bash
ddf-tools auth login --store
ddf-tools store bundle upload ./output/ --state beta
```

#### Bulk operations

The bulk command will run various operation on DDF files.

##### uuid operation

The uuid operation will generate a new UUID for each DDF file in the given directory.
Limited to 100 files at a time.

```bash
ddf-tools bulk uuid ./devices/
```

Like `bundle --upload`, it sends `DDF_STORE_TOKEN`, else the saved store account
(`ddf-tools auth login --store`).

`bulk uuid` also accepts `-s, --store-url` and is refused by `--read-only` or `DDF_READ_ONLY=1`,
because it reserves UUIDs on the store.

Each updated file is printed on stdout (`<file>: <uuid>`); skipped and invalid files go to stderr.
It exits 0 when every DDF without a UUID gets one (or none lacks one), 6 when some files are not
valid JSON and the others are updated, 1 when every file to edit is invalid, 2 for a missing path
or more than 100 files to edit, and 3, 4 or 5 when the store refuses the call, is not found or
cannot be reached. `--json` prints
`{ "updated": [{ file, uuid }], "skipped": [{ file, reason }], "invalid": [{ file, message }] }`,
where `reason` is `has_uuid` or `not_a_ddf`.

#### Store accounts

`ddf-tools auth … --store` manages store accounts, one per store URL, with a default one. They are
saved in `config.json` (mode 0600), which keeps only the store token, never the password.

```bash
ddf-tools auth login --store                     # email and password, on a terminal
ddf-tools auth login --store --url https://store.example
echo "$TOKEN" | ddf-tools auth login --store --token-stdin
ddf-tools auth list --store                      # no network call
ddf-tools auth status --store --json             # checks every account online
ddf-tools auth switch --store --url https://store.example
ddf-tools auth logout --store                    # local only: revoke the token in the web interface
ddf-tools auth token --store                     # prints the token on stdout
```

- `login` with an email and a password opens a session, creates a token named
  `ddf-tools CLI on <hostname>`, then closes the session. Without a terminal, use `--token-stdin`.
- No secret is ever accepted as an argument.
- In CI, `DDF_STORE_URL` and `DDF_STORE_TOKEN` are enough and nothing is written to disk. When
  `DDF_STORE_TOKEN` is set, it wins over the saved account: `switch` and `logout` refuse to act on
  the store it applies to, and `login` warns.
- The default account is the one `store` commands use without flags: the `DDF_STORE_TOKEN` one, else
  the account saved for `DDF_STORE_URL`, else the saved default. Logging out of the saved default
  leaves no default until `auth switch`.
- `auth status` exits non-zero only when the default account is invalid (3) or unreachable (5); with
  no account at all, it exits 0.
- `--read-only` refuses `login` and `logout`.

#### Gateway profiles

`ddf-tools auth …` without `--store` manages gateway profiles: one per deCONZ gateway, identified by
its bridge ID, with a default one kept apart from the default store account. They are saved in
`config.json` (mode 0600) with the gateway's URL and API key.

```bash
ddf-tools auth login                             # on a terminal: search, choose, then get a key
ddf-tools auth login --url http://192.168.1.10:80 --name home
ddf-tools auth login --phoscon                   # also ask https://phoscon.de/discover
printf '%s' "$KEY" | ddf-tools auth login --url http://192.168.1.10 --api-key-stdin
printf '%s' "$PASSWORD" | ddf-tools auth login --url http://192.168.1.10 --password-stdin
ddf-tools auth list                              # no network call
ddf-tools auth status --json                     # diagnoses every gateway
ddf-tools auth switch -g home
ddf-tools auth logout -g home                    # revokes the key on the gateway first
ddf-tools auth logout -g home --local-only
ddf-tools auth token -g home                     # prints the API key on stdout
```

- Without `--url`, `login` searches on a terminal: SSDP for about 3 s, then the local addresses
  `http://localhost:80`, `http://localhost:8080`, `http://homeassistant.local:40850` and
  `http://core-deconz.local.hass.io:40850`, each read without a key; then you choose. The Phoscon
  discovery service is only asked with `--phoscon`, and a failure there is only a warning. Without
  a terminal, `--url` is required (exit code 2).
- The API key comes from `--api-key-stdin`, else from the Phoscon password (`--password-stdin`, or
  asked on a terminal; leave it empty to skip), else by unlocking the gateway: click
  “Authenticate app” in Phoscon (Gateway › Advanced) within 60 s while `login` retries every 2 s.
  The key is named `ddf-tools#<hostname>` on the gateway. No secret is ever accepted as an argument.
- The profile is named after the gateway (as a slug), or `--name`. Logging in again to the same
  gateway updates its profile; a profile name that belongs to another bridge ID is refused.
- The gateway a command uses is `-g, --gateway <profile>` (anywhere on the command line), else
  `DDF_GATEWAY_URL` with `DDF_GATEWAY_API_KEY` (both or neither), else `DDF_GATEWAY` (a profile
  name), else the default profile. The environment is never written to `config.json`; `switch` and
  `logout` refuse to act on a gateway it chose, and `login` warns.
- `auth status` reports `ok`, `invalid_api_key`, `bridge_id_mismatch` or `unreachable` for each
  gateway, with its versions and where its URL and key come from. It exits non-zero only when the
  default gateway fails: 3 (key refused), 4 (another gateway at that address) or 5 (unreachable).
- `logout` removes the profile even when the gateway cannot be reached, with a warning.
- `--read-only` refuses `login` and `logout`.

#### Store

`ddf-tools store <module> <command>` reads and publishes on a DDF store. The commands are
generated from the store API client: `ddf-tools store --help` lists them.

```bash
ddf-tools store bundle search --vendor IKEA
ddf-tools store bundle get <id> --json
ddf-tools store bundle versions <id>
ddf-tools store bundle download <id> --out-file starkvind.ddb
ddf-tools store bundle upload starkvind.ddb dist/ --state beta
ddf-tools store bundle sign <id> --state beta
ddf-tools store bundle deprecate <id> --message "Replaced by a newer DDF."
ddf-tools store account get
echo "$PRIVATE_KEY" | ddf-tools store account update --private-key-stdin
ddf-tools store uuid generate --count 3
ddf-tools store user find --public-key <key>
ddf-tools store health get
```

- `-s, --store-url <url>`, accepted anywhere after `store`, picks another store. Without it the
  CLI uses `DDF_STORE_URL`, then the default store account, then https://ddf.cryonet.io.
- The token (`DDF_STORE_TOKEN`, else the account saved for that URL) is sent when one is known and
  never required before the call. A 401 or 403 exits with code 3.
- Secret fields (`private_key`) are read only from stdin (`--private-key-stdin`), never from
  `--body`, and masked as `********` in every output, `store api` included, unless `--show-secrets`.
- `store bundle deprecate` is destructive: it asks for confirmation on a terminal, and needs
  `--yes` otherwise, also through `store api bundle.deprecate`.
- `store bundle download` saves the file under the name the store sends (else `<id>.ddb`) in the
  current directory; `--out-file <path>` picks the path and `--out-file -` writes to stdout, never
  to a terminal. `--json` prints `{ path, bytes }`.
- `store bundle upload <paths…>` publishes `.ddb` files, and every `.ddb` of a directory
  (recursively, sorted), at `--state alpha|beta|stable` (default `alpha`; beta and stable need a
  contributor). A file the store refuses, such as `bundle_hash_already_exists` for a bundle already
  published, does not stop the others. In human output, one line per uploaded file on stdout and
  one per failure on stderr; `--json` prints
  `{ "results": [{ file, success: true, id, url } | { file, success: false, error: { code, message } }] }`.
  It exits 0 when every file is uploaded, 6 when only some are, 1 when none is.
- `ddf-tools store api` reaches any endpoint and always prints JSON: a raw path relative to the
  store root (`store api GET /v1/bundles?vendor=IKEA`, `store api GET /health`) or a named
  endpoint (`store api bundle.get --param id=<id>`). `--body <json|@file|->` sends a JSON body;
  `--param` values are merged on top.

#### Gateway

`ddf-tools gateway <module> <command>` (alias `gw`) drives a deCONZ gateway. The commands are
generated from the gateway API client, one module per client module: `config`, `light`, `sensor`,
`group`, `scene`, `device`, `ddf`, `alarm-system`, `rule`, `schedule`, `resourcelink`, `touchlink`,
`userparameter`, `capabilities` and `info`. `ddf-tools gateway --help` lists them.

```bash
ddf-tools gw light list
ddf-tools gw light set-state Ceiling --on --bri 128
ddf-tools gw light set-state 2 --body '{"xy":[0.3,0.3]}' --no-on
ddf-tools gw sensor set-schedule Thermostat W127 --body @schedule.json
ddf-tools gw device introspect-item 00:15:8d:00:00:00:00:03-01-0406 state/presence
echo 1234 | ddf-tools gw alarm-system disarm 1 --code0-stdin
ddf-tools gw ddf upload plug.ddb sensor.ddb
ddf-tools gw api GET /lights/2
ddf-tools gw api light.setState --param id=2 --body -
```

- Path parameters are positionals, in path order; query parameters and scalar body fields are
  flags (`--bri 128`, `--on`/`--no-on`). Objects and lists go in `--body <json|@file|->`, and the
  flags are merged on top. An endpoint whose whole body is a list or any JSON value (thermostat
  schedule, user parameter) takes it from `--body` alone. Parameters are validated before the
  call: a failure exits 2.
- `-g, --gateway <profile>`, accepted anywhere after `gateway`, picks a profile. Without it the
  CLI uses `DDF_GATEWAY_URL` with `DDF_GATEWAY_API_KEY`, then `DDF_GATEWAY`, then the default
  profile (see [Gateway profiles](#gateway-profiles)). Without any, it exits 3 with the
  `auth login` hint, like when the gateway refuses the key.
- A light, sensor, group, scene, rule, schedule, resource link or alarm system is given by its id,
  its exact `uniqueid`, its exact name (case-insensitive) or a part of a single name. When several
  match, the command exits 2 and lists the candidates (in `candidates` of the JSON error); when
  none does, it exits 4. A destructive command takes no part of a name. A device is given by its
  `uniqueid`.
- Destructive commands (`delete`, `config reset`…) ask for confirmation on a terminal, and need
  `--yes` otherwise. Secret fields (`code0`) are read only from stdin (`--code0-stdin`).
- A partial success (the gateway applied some fields and refused others) exits 6; the hint shows
  what was applied.
- `gateway ddf upload <files…>` uploads `.ddb` bundles, one request per file;
  `--json` prints `{ "results": [{ file, success: true, id } | { file, success: false, error: { code, message } }] }`.
  It exits 0 when every file is uploaded, 6 when only some are, 1 when none is.
- `ddf-tools gateway api` reaches any endpoint and always prints JSON: a raw path after
  `/api/<key>`, which the CLI adds (`gw api GET /lights/3`), or a named endpoint
  (`gw api light.setState --param id=3 --body -`), validated like the generated command. `--raw`
  prints the response as the gateway sent it, before normalization.
- `auth` creates and revokes API keys: those endpoints are not in the group.
- `gateway <module> watch [ids…]` (on `light`, `sensor`, `group`, `alarm-system`) prints a
  snapshot of the resources, then each event about them; `gateway watch` prints the raw stream of
  the whole gateway. They stop with exit 0 at `--timeout`, after `--count` events or on Ctrl-C.
- `--until <expr>` stops a watch at the first event that meets a condition, which is then the last
  line printed (exit 0): `gw sensor watch "Kitchen switch" --until "state.buttonevent=1002|2002"
  --timeout 60s`. A condition is `path[operator value]`: a dotted path into the event as received
  (`e`, `r`, `id`, `state.buttonevent`; a number indexes an array), then `=`, `!=`, `<`, `<=`, `>`
  or `>=` (the last four on numbers only), or the path alone to test that the field is present.
  `a|b` matches either value, `\|` and `\,` are a literal `|` and `,`; repeat `--until` to require
  several conditions on the same event. A value is a number, `true`/`false` or `null` as written,
  otherwise text, and matches only a field of the same type, except that a number also matches the
  same text: `id=5` matches the `"id": "5"` deCONZ sends (`<`, `<=`, `>` and `>=` stay on numbers).
  Snapshots, the resource printed by `--merged` and
  events left out by the filters are never tested. When `--timeout` or `--count` comes first, the
  command exits 7 with `kind: "until-not-met"`. A malformed condition exits 2 before connecting;
  on `<module> watch`, a path the module's events do not have gets a warning on stderr.

#### Output, exit codes and errors

`--output <human|json>` (or `--json`) chooses the format; if it is given at several levels, the
one closest to the command wins. Without it the CLI uses `DDF_OUTPUT`, then the `output` setting,
then `human`. stdout carries only the data; spinners, warnings and notices go to stderr.
Colors are used only on a terminal, and never with `NO_COLOR`.

| Code | Meaning                                 |
| ---- | --------------------------------------- |
| 0    | Success                                 |
| 1    | Generic failure                         |
| 2    | Usage: bad flags, validation, read-only |
| 3    | Authentication                          |
| 4    | Not found                               |
| 5    | Network or timeout                      |
| 6    | Partial success                         |
| 7    | `watch --until` condition not met       |

Code 7 comes with `gateway … watch --until`. A 401 or 403 from the store exits 3 with a hint that
names `auth login --store`.

Failures that stay on your machine follow one rule: a problem with the command line exits 2 (a
missing path, a directory without input files, an unknown option value, incompatible options),
a problem with the files themselves exits 1 (invalid DDF or JSON, a bundle that cannot be built,
a file that cannot be written). This holds for `validate`, `bundle` and `bulk uuid`.

In JSON, a failure is written to stderr as one line, `{ "error": { kind, code, message, hint } }`,
and stdout carries only the data. An ambiguous resource name adds `candidates: [{ id, name }]`.
Besides the API kinds (`network`, `http`, `store`, `deconz`, `parse`),
`kind` is `usage`, `policy`, `auth`, `config`, `validation` (invalid local files), `filesystem`
(a local file cannot be written) or `internal`. When some files fail, `validate`, `bundle --upload`
and `bulk uuid` still write their result on stdout, so the per-file details are there.

#### Catalogue

`--help --json` prints a JSON description of any level, for scripts and agents:
`ddf-tools --help --json`, `ddf-tools store --help --json` (modules and commands with
`description` and `destructive`), `ddf-tools store bundle get --help --json` (positionals,
options and the JSON Schema of `--body`).

#### Read-only mode

`--read-only` or `DDF_READ_ONLY=1` refuses every remote write with exit code 2 and
`kind: "policy"`: every non-GET `store` command (`uuid generate` included), non-GET `store api`
calls, `store bundle upload`, `auth login`, `auth logout`, `bundle --upload` and `bulk uuid`. It cannot be saved in the settings.

#### Dry run

`--dry`, at any level of the command line, prints the HTTP request a command would send (method,
URL, headers and body) instead of sending it, then stops with exit code 0. A command that only
writes the config (`settings set`, `auth switch`…) prints `Would write <path>` instead.

```text
$ ddf-tools gw light set-state 1 --on --dry
PUT http://gateway/api/<redacted>/lights/1/state
accept: application/vnd.ddel.v1.1
content-type: application/json

{
  "on": true
}
```

When the command needs the response of that request to go on (a light given by its name is first
looked up in `GET /lights`, an upload of several files…), only that first request is printed, and a
warning on stderr says the next ones are not shown. With `--json`, the output is
`{ "dry": true, "complete": <boolean>, "request": { method, url, headers, body } }`, where
`complete` is `false` in that case. A dry run sends nothing, so `--read-only` lets it through and a
destructive command does not ask for confirmation.

#### Secrets in the output

The API keys and tokens of the run (from `DDF_GATEWAY_API_KEY`, `DDF_STORE_TOKEN`, the saved
config, stdin or a prompt) are replaced with `<redacted>` in errors, warnings and the `--dry`
output, and `Authorization` headers are always redacted there. `--show-secrets` prints them as
they are.

#### Schema warnings

When a store or gateway response does not match the schema the CLI expects (a key a newer
deCONZ added…), the command still succeeds and a warning on stderr, in yellow on a terminal,
gives the number of differences. `--verbose` or `DDF_VERBOSE=1` lists each of them:

```text
Warning: the response of GET http://gateway/api/<redacted>/lights does not match its schema (1 difference):
  - 1.unknownkey: Unrecognized key
```

#### Settings

```bash
ddf-tools settings set output json
ddf-tools settings get output
ddf-tools settings list
```

Settings live in `config.json`, in `$XDG_CONFIG_HOME/ddf-tools` (`~/.config/ddf-tools` by
default) or `%APPDATA%\ddf-tools` on Windows, or in `DDF_TOOLS_CONFIG_DIR`. The file is created
with mode 0600 in a 0700 directory.
