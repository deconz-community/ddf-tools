---
"@deconz-community/cli": major
---

Remove the commands and options that 2.0.0 replaces. Each one is hidden from `--help` and `--help --json`, and using it exits 2 with a message and a `hint` that give its replacement, without any network call:

- `--store-token` is removed from `bundle` and `bulk uuid`: sign in with `ddf-tools auth login --store`, or set `DDF_STORE_TOKEN` (with `DDF_STORE_URL`) in CI. The token now comes only from `DDF_STORE_TOKEN` or the saved store account.
- `upload` and `bulk upload` are removed: use `ddf-tools store bundle upload <paths…>`, which takes files and directories. `bulk` now has only `uuid`.
- `bundle --store-bundle-status <status>` is renamed `--state <alpha|beta|stable>` (default `alpha`, like `store bundle upload`).
- `bundle --private-key <key>` is replaced by `--private-key-stdin`, which reads the keys from stdin: a secret is never given as an argument.
- `bundle -o, --output <path>` is renamed `-o, --out-dir <path>`; `-o` is unchanged.
- `--output <human|json>` is now the output format everywhere, `bundle` included: the flag wins, then `DDF_OUTPUT`, then the `output` setting, then `human`.
- The CLI needs Node.js 22 or newer.
