---
"@deconz-community/cli": major
---

Add the `store` group, generated from `@deconz-community/api-client/store`: `store bundle search|get|versions`, `store user get|find` and `store health get` work without an account, and `store api` reaches any endpoint (raw path or named endpoint, JSON output, `--raw`). `-s, --store-url` picks the store anywhere after `store`, otherwise `DDF_STORE_URL`, otherwise `https://ddf.cryonet.io`; `bundle` and `bulk uuid` also accept `-s` and `DDF_STORE_URL`.

New output foundation: `--output <human|json>` and `--json` (the flag closest to the command wins, then `DDF_OUTPUT`, then `settings`, then `human`), stdout reserved for data, exit codes 0 to 6, and a `{ "error": { kind, code, message, hint } }` error on stderr in JSON for the `store` and `settings` commands. `settings get|set|list` saves settings in `config.json` (`DDF_TOOLS_CONFIG_DIR`, otherwise XDG or `%APPDATA%`). `--help --json` describes the CLI at every level. `--read-only` or `DDF_READ_ONLY=1` refuses every remote write (non-`GET` `store api` calls, `bundle --upload`, `upload`, `bulk upload`, `bulk uuid`) with exit code 2.
