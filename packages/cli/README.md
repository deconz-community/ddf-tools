# Command line tool

A command line tool for working with DDFs.

## Installation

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

#### Bundle

The bundle command will bundle the DDFs from the given json DDF source file.
Make sure the DDFs are valid before bundling them.

```bash
ddf-tools bundle --help
ddf-tools bundle -o ./output/ devices/ikea/starkvind_air_purifier.json
ddf-tools bundle -o ./output/ devices/
ddf-tools bundle --upload --store-token <token> devices/
```

##### Argument <path> (required)

The path to the json DDF source file or a directory containing the json DDF source files.
If a directory is provided, all json files in the directory will be bundled.

##### -g, --generic <path>

The directory where all generic files are located.
If not provided, the bundler will look for the generic directory in parent directories.

##### -o, --output <path>

The directory where the bundled DDFs will be saved.
Defaults to the DDF directory.

##### --no-validate

Skip the validation of the DDFs.

##### --private-key <privateKey>

The private key to sign the DDFs with. If upload enabled your private key will be used to sign the DDFs.

##### --upload

Upload the DDFs to the DDF server.

##### -s, --store-url <url>

The url of the DDF server to upload the DDFs to. Defaults to `DDF_STORE_URL`, then the default store account (`auth login --store`), then the global DDF server at https://ddf.cryonet.io.

##### --read-only

Refuse `--upload` (also `DDF_READ_ONLY=1`).

##### --store-token <token>

The store token to authenticate with the DDF server. Without it, the CLI uses `DDF_STORE_TOKEN`,
then the store account saved by `ddf-tools auth login --store`, and uploads anonymously when none is
known. When it is given, the saved accounts are not consulted, not even for the URL.

##### --store-bundle-status <status>

Status of the bundle (alpha, beta, stable) (default: "alpha")

##### --file-modified-method <method>

Method to use to get the last modified date of the files (gitlog, mtime, ctime) (default: "gitlog")

##### --debug

Enable debug mode.

#### Store uploads

Upload an existing DDB bundle or upload every `.ddb` file in a directory. Both commands
report success or failure for each file; uploads default to the `alpha` state. They will be
removed in 2.0.0: use `store bundle upload` (see [Store](#store)).

```bash
ddf-tools upload ./output/device.ddb --store-url https://store.example --store-token <token>
ddf-tools bulk upload ./output/ --store-url https://store.example --store-token <token> --state beta
```

`--state` accepts `alpha`, `beta`, or `stable`. Beta and stable publishing requires a
contributor account.

#### Bulk operations

The bulk command will run various operation on DDF files.

##### uuid operation

The uuid operation will generate a new UUID for each DDF file in the given directory.
Limited to 100 files at a time.

```bash
ddf-tools bulk uuid ./devices/
```

Like `bundle --upload` and `upload`, it sends `--store-token`, else `DDF_STORE_TOKEN`, else the saved
store account.

`bulk uuid` also accepts `-s, --store-url` and is refused by `--read-only` or `DDF_READ_ONLY=1`,
because it reserves UUIDs on the store.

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
- `auth` without `--store` will manage gateway profiles; until then it asks for `--store`.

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
  It exits 0 when every file is uploaded, 6 when only some are, 1 when none is. It replaces
  `upload` and `bulk upload`, and takes no `--store-token`.
- `ddf-tools store api` reaches any endpoint and always prints JSON: a raw path relative to the
  store root (`store api GET /v1/bundles?vendor=IKEA`, `store api GET /health`) or a named
  endpoint (`store api bundle.get --param id=<id>`). `--body <json|@file|->` sends a JSON body;
  `--param` values are merged on top.

#### Output, exit codes and errors

`--output <human|json>` (or `--json`) chooses the format; if it is given at several levels, the
one closest to the command wins. Without it the CLI uses `DDF_OUTPUT`, then the `output` setting,
then `human`. stdout carries only the data; notices go to stderr.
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

In JSON, a failure is written to stderr as `{ "error": { kind, code, message, hint } }`.

#### Catalogue

`--help --json` prints a JSON description of any level, for scripts and agents:
`ddf-tools --help --json`, `ddf-tools store --help --json` (modules and commands with
`description` and `destructive`), `ddf-tools store bundle get --help --json` (positionals,
options and the JSON Schema of `--body`).

#### Read-only mode

`--read-only` or `DDF_READ_ONLY=1` refuses every remote write with exit code 2 and
`kind: "policy"`: every non-GET `store` command (`uuid generate` included), non-GET `store api`
calls, `store bundle upload`, `auth login`, `auth logout`, `bundle --upload`, `upload`,
`bulk upload` and `bulk uuid`. It cannot be saved in the settings.

#### Settings

```bash
ddf-tools settings set output json
ddf-tools settings get output
ddf-tools settings list
```

Settings live in `config.json`, in `$XDG_CONFIG_HOME/ddf-tools` (`~/.config/ddf-tools` by
default) or `%APPDATA%\ddf-tools` on Windows, or in `DDF_TOOLS_CONFIG_DIR`. The file is created
with mode 0600 in a 0700 directory.
