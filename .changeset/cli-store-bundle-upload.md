---
"@deconz-community/cli": major
---

Add `store bundle upload <paths…>`, which publishes `.ddb` files and every `.ddb` of a directory (walked recursively, sorted) at `--state alpha|beta|stable` (default `alpha`). It uses the store and token resolved like the other `store` commands (`-s`, `DDF_STORE_URL`, `DDF_STORE_TOKEN`, the saved account) and takes no `--store-token`. Each file gets its own result, and a file the store refuses (`bundle_hash_already_exists`…) does not stop the others: `--json` prints `{ "results": [{ file, success: true, id, url } | { file, success: false, error: { code, message } }] }`, and human output writes one line per uploaded file on stdout and one per failure on stderr. It exits 0 when every file is uploaded, 6 when only some are, 1 when none is; 3 when the store refuses the token, with the `auth login --store` hint; 5 when the store cannot be reached; 2 under `--read-only`. It replaces `upload` and `bulk upload`, which are removed in 2.0.0. `bundle --upload` now sends its bundles through the same code, with unchanged flags, output and exit codes.

In generated command groups, a hand-written command now replaces the generated command of the same path, in the command tree and in the `--help --json` catalogue.
