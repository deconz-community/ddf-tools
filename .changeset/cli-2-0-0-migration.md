---
"@deconz-community/cli": major
---

**Migrating to 2.0.0.** The CLI now covers the store and the deCONZ gateway through `@deconz-community/api-client`, with one output format and one exit code table for every command. What to change in scripts and CI:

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
