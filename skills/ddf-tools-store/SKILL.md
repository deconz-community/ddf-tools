---
name: ddf-tools-store
description: Use the ddf-tools CLI against the DDF store. Use to search, inspect, download, publish, sign or deprecate DDF bundles, generate DDF UUIDs, look up store accounts (yours or the owner of a signing key), or when the user mentions the DDF store or publishing a bundle.
metadata:
  min-cli-version: "2.0.0"
---

Every store operation goes through `ddf-tools store <module> <command>`. This skill covers everything under `store`, including `store bundle upload`. The CLI is the source of truth: discover commands from its catalogue rather than from memory. Logging in, saved accounts and DDF file work live in the `ddf-tools` skill.

## 1. Check the CLI

Run `ddf-tools --version`. If it is missing or older than `min-cli-version`, give the human this command to run, and wait:

```bash
npm install -g @deconz-community/cli
```

If `min-cli-version` is `next`, this skill describes a CLI release that is not published yet: tell the human, then check every command with `--help` before running it.

## 2. Pick the store and authenticate only when needed

Reading the store needs no account. Run reads (`bundle search|get|versions|download`, `user`, `health`) straight away.

- The CLI sends a store token when it knows one (`DDF_STORE_TOKEN`, else the saved store account), and never asks for one up front.
- On exit code 3, or before any write, run `ddf-tools auth status --store --json`. If no store account fits, ask the human to run `ddf-tools auth login --store` in their own terminal. Store tokens stay out of the conversation.
- The store is `DDF_STORE_URL`, else the default store account's, else the official store. Pass `-s <url>` (`--store-url`, anywhere after `store`) only when the human names another store. A store without a saved account gets anonymous calls.

## 3. Discover the command

1. `ddf-tools store --help --json`: every module and command, with its description and `destructive` flag.
2. `ddf-tools store <module> <command> --help --json`: positionals, flags and the JSON Schema of `--body`.

When no generated command fits, use the escape hatch. It takes a raw path from the store root or a named endpoint, and always prints JSON:

```bash
ddf-tools store api GET /v1/bundles/<id>
ddf-tools store api bundle.get --param id=<id>
```

## 4. Run it

Always pass `--json`. stdout carries only data; warnings go to stderr.

| Exit code | Meaning                                                          | What to do                                             |
| --------- | ---------------------------------------------------------------- | ------------------------------------------------------ |
| 0         | Success                                                          | Read stdout.                                           |
| 1         | Generic failure                                                  | Report the error to the human.                         |
| 2         | Usage: bad flags, validation, missing `--yes`, read-only refusal | Fix the call, or ask the human.                        |
| 3         | Authentication                                                   | Back to step 2.                                        |
| 4         | Not found                                                        | Re-check the id with a search.                         |
| 5         | Network or timeout                                               | Report it; the store may be down (`store health get`). |
| 6         | Partial success                                                  | Report both what succeeded and what failed.            |

On failure, stderr holds `{ "error": { kind, code, message, hint } }`. Follow `hint`.

## Writes need the human's go-ahead

The store is a public, shared service. Before any command that is not a read (`bundle upload`, `bundle sign`, `bundle deprecate`, `account update`, `uuid generate`, or `store api` with a method other than `GET`), state what it will do and wait for the human's explicit confirmation in this conversation.

A `destructive` command (`bundle deprecate`) also fails with exit code 2 without `--yes` outside a terminal. Add `--yes` only after that confirmation.

When the human asks you only to look, run with `--read-only` (or `DDF_READ_ONLY=1`). Every write then fails with exit code 2 and `kind: "policy"`.

## Publishing bundles

`ddf-tools store bundle upload <paths…> --json` publishes `.ddb` files; directories are walked recursively. `--state alpha|beta|stable` picks the bundle state (default `alpha`; `beta` and `stable` need a contributor account). The result lists one entry per file:

```json
{
  "results": [
    { "file": "a.ddb", "success": true, "id": "…", "url": "…" },
    { "file": "b.ddb", "success": false, "error": { "code": "…", "message": "…" } }
  ]
}
```

It exits 0 when every file is published, 6 when only some are, 1 when none is. Report failed files one by one; `bundle_hash_already_exists` means that exact bundle is already on the store. Build bundles first with `ddf-tools bundle` (see the `ddf-tools` skill).

## Downloads

`ddf-tools store bundle download <id> --out-file <path>` writes the `.ddb` file; without `--out-file` it uses the store's file name in the current directory. `--out-file -` writes to stdout, in a pipe only. With `--json` it prints `{ path, bytes }`.

## Secrets

Some fields are secret (for example the account's `private_key`). The CLI masks them in every output.

- Pass `--show-secrets` only when the human explicitly asks, and keep every secret out of your reply.
- A secret is written only through `--<field>-stdin` (for example `store account update --private-key-stdin`). Give the human that command to run in their own terminal.

## Store concepts

For bundles, bundle states, signatures, DDF UUIDs and store accounts, read [reference.md](reference.md).
