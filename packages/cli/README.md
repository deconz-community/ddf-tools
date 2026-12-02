# Command line tool

A command line tool for working with DDFs.

## Installation

```bash
npm install -g @deconz-community/cli
```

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

The url of the DDF server to upload the DDFs to. Defaults to `DDF_STORE_URL`, then the global DDF server at https://ddf.cryonet.io.

##### --read-only

Refuse `--upload` (also `DDF_READ_ONLY=1`).

##### --store-token <token>

The token to authenticate with the DDF server.

##### --store-bundle-status <status>

Status of the bundle (alpha, beta, stable) (default: "alpha")

##### --file-modified-method <method>

Method to use to get the last modified date of the files (gitlog, mtime, ctime) (default: "gitlog")

##### --debug

Enable debug mode.

#### Store uploads

Upload an existing DDB bundle or upload every `.ddb` file in a directory. Both commands
report success or failure for each file; uploads default to the `alpha` state.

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
ddf-tools bulk uuid --store-token <token> ./devices/
```

`bulk uuid` also accepts `-s, --store-url` and is refused by `--read-only` or `DDF_READ_ONLY=1`,
because it reserves UUIDs on the store.

#### Store

`ddf-tools store <module> <command>` explores a DDF store without an account. The commands are
generated from the store API client: `ddf-tools store --help` lists them.

```bash
ddf-tools store bundle search --vendor IKEA
ddf-tools store bundle get <id> --json
ddf-tools store bundle versions <id>
ddf-tools store user find --public-key <key>
ddf-tools store health get
```

- `-s, --store-url <url>`, accepted anywhere after `store`, picks another store. Without it the
  CLI uses `DDF_STORE_URL`, then https://ddf.cryonet.io.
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
`kind: "policy"`: non-GET `store api` calls, `bundle --upload`, `upload`, `bulk upload` and `bulk uuid`. It cannot be
saved in the settings.

#### Settings

```bash
ddf-tools settings set output json
ddf-tools settings get output
ddf-tools settings list
```

Settings live in `config.json`, in `$XDG_CONFIG_HOME/ddf-tools` (`~/.config/ddf-tools` by
default) or `%APPDATA%\ddf-tools` on Windows, or in `DDF_TOOLS_CONFIG_DIR`. The file is created
with mode 0600 in a 0700 directory.
