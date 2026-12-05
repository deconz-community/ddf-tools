---
"@deconz-community/cli": major
---

`validate`, `bundle` (including `--upload`) and `bulk uuid` now follow the exit code table of the other commands, and no failure exits 0 any more. A command-line problem exits 2 (a missing path, a directory without input files, an unknown `--state` or `--file-modified-method`, `bundle` without `--upload` or `-o`, no generic directory, more than 100 files for `bulk uuid`). A problem with the files exits 1 (invalid DDFs or JSON for `validate`, a DDF that cannot be bundled, a file that cannot be written). From the store, a 401 or 403 exits 3 with a hint that names `auth login --store`, a 404 exits 4, and a network error or timeout exits 5. `bundle --upload` exits like `store bundle upload`: 6 when only some bundles are uploaded, 1 when none is. `bulk uuid` exits 6 when some files are invalid JSON and the others got their UUID.

In JSON (`--json`, `--output json`, `DDF_OUTPUT=json` or the `output` setting), these commands write any failure to stderr as one `{ "error": { kind, code, message, hint } }` line, and their result to stdout: `validate` prints `{ validator, checked, skipped, errors }`, `bundle` prints `{ bundles: [{ source, name, hash, validation, path? }], results? }` (with `results` as in `store bundle upload`), and `bulk uuid` prints `{ updated, skipped, invalid }`. The result is printed even when some files fail.

In human output, data goes to stdout (written bundles, upload URLs, updated files, the `validate` summary), and spinners, warnings and per-file failures go to stderr. Spinners only animate on a terminal, and colors are only used on a terminal without `NO_COLOR`. Validation errors found by `bundle` are still embedded in the bundle and do not fail the command.
