---
name: ddf-tools
description: Use the ddf-tools CLI for everything outside its store and gateway command groups. Use to log in to a deCONZ gateway or the DDF store, manage saved gateway profiles, store accounts or CLI settings, or to validate, bundle or add UUIDs to DDF files.
metadata:
  min-cli-version: "2.0.0"
---

This skill covers the top-level commands of `ddf-tools` other than `store` and `gateway`. Everything under `ddf-tools store`, publishing included, lives in the `ddf-tools-store` skill; everything under `ddf-tools gateway` lives in the `ddf-tools-gateway` skill. Options change between versions: read `ddf-tools <command> --help` before building a call.

## 1. Check the CLI

Run `ddf-tools --version`. If it is missing or older than `min-cli-version`, give the human this command to run, and wait:

```bash
npm install -g @deconz-community/cli
```

If `min-cli-version` is `next`, this skill describes a CLI release that is not published yet: tell the human, then check every command with `--help` before running it.

## 2. Run commands

Pass `--json` to every command. stdout carries only data; warnings go to stderr. `ddf-tools --help --json` describes every command, and `ddf-tools <command> --help --json` its positionals and flags.

| Exit code | Meaning                                                          | What to do                                  |
| --------- | ---------------------------------------------------------------- | ------------------------------------------- |
| 0         | Success                                                          | Read stdout.                                |
| 1         | Generic failure                                                  | Report the error to the human.              |
| 2         | Usage: bad flags, validation, missing `--yes`, read-only refusal | Fix the call, or ask the human.             |
| 3         | Authentication                                                   | See Authentication below.                   |
| 4         | Not found                                                        | Re-check the path or id.                    |
| 5         | Network or timeout                                               | Report it.                                  |
| 6         | Partial success                                                  | Report both what succeeded and what failed. |

On failure, stderr holds `{ "error": { kind, code, message, hint } }`. Follow `hint`.

A `destructive` command (flagged in the catalogue) asks for confirmation on a terminal and fails with exit code 2 without `--yes` otherwise. Add `--yes` only after the human's explicit confirmation in this conversation.

When the human asks you only to look, run with `--read-only` (or `DDF_READ_ONLY=1`). Every remote write, `auth login` and `auth logout` then fail with exit code 2 and `kind: "policy"`.

## Authentication (`auth`)

Secrets stay out of the conversation. The CLI reads them only from a prompt, `--*-stdin` or `DDF_*` environment variables, so ask the human to run any command that takes a secret in their own terminal.

Gateway profiles are managed without a flag: one profile per deCONZ gateway, one of them the default. `-g <profile>` picks another one. Driving the gateway itself is the `ddf-tools-gateway` skill.

- `ddf-tools auth status --json`: diagnoses every gateway (`ok`, `invalid_api_key`, `bridge_id_mismatch`, `unreachable`) with its versions. Safe to run anytime.
- `ddf-tools auth list --json`: the saved gateway profiles and the default one, without a network call.
- `ddf-tools auth login`: the human runs it, because it searches the network, asks for the Phoscon password or waits for them to click “Authenticate app” in Phoscon. Without a terminal it needs `--url`; `--name` names the profile.
- `ddf-tools auth switch -g <profile>`: changes the default gateway. Ask first: it affects the human's later commands too.
- `ddf-tools auth logout -g <profile>`: revokes the API key on the gateway and forgets the profile (`--local-only` keeps the key on the gateway). Run it only after explicit confirmation.
- `ddf-tools auth token -g <profile>`: prints the profile's API key, a secret. Use it only when the human asks for it, and keep its output out of your reply.

`DDF_GATEWAY_URL` with `DDF_GATEWAY_API_KEY`, or `DDF_GATEWAY` (a profile name), win over the default profile; `auth switch` and `auth logout` then refuse to act on that gateway.

Store accounts are managed with `--store`: one account per store URL, one of them the default. `--url <url>` picks another store than the default one.

- `ddf-tools auth status --store --json`: checks every saved store account online. Safe to run anytime.
- `ddf-tools auth list --store --json`: the saved store accounts and the default one, without a network call.
- `ddf-tools auth login --store`: the human runs it, because it asks for an email and a password. `--token-stdin` imports an existing store token instead.
- `ddf-tools auth switch --store --url <url>`: changes the default account. Ask first: it affects the human's later commands too.
- `ddf-tools auth logout --store`: forgets the saved account, locally only; it prints the token to revoke in the store's web interface. Run it only after explicit confirmation.
- `ddf-tools auth token --store`: prints the store token, a secret. Use it only when the human asks for it, and keep its output out of your reply.

`DDF_STORE_URL` and `DDF_STORE_TOKEN` win over the saved accounts (the usual setup in CI); `auth switch` and `auth logout` then refuse to act on that store.

## Settings (`settings`)

`ddf-tools settings list`, `ddf-tools settings get <key>` and `ddf-tools settings set <key> <value>` read and write global CLI preferences (for example `output`). Change a setting only when the human asks: it persists beyond this session.

## Working on DDF files

The usual pipeline is validate, bundle, then publish.

1. `ddf-tools validate --directory <dir>`: validates every DDF in the directory. The generic files (`generic/`) must be reachable. `--no-skip` also validates files that set `ddfvalidate: false`.
2. `ddf-tools bundle <file|dir> -o <dir>`: builds `.ddb` bundles into `<dir>`, validating first unless `--no-validate` is passed. `-g <dir>` points at the generic files when they are not in a parent directory.
3. `ddf-tools store bundle upload <dir>`: publishes the bundles. See the `ddf-tools-store` skill: it needs a store account and the human's go-ahead.

`bundle --upload` builds and publishes in one go, a shortcut meant for CI; its state option is in `bundle --help`. With a human, prefer the two steps above.

`upload` and `bulk upload` no longer exist: use `store bundle upload`.

## DDF UUIDs

- `ddf-tools bulk uuid <file|dir>`: writes a missing UUID into DDF files. It rewrites the files in place and reserves the UUIDs on the store: show the human the affected files and get their go-ahead first. It is blocked by `--read-only`.
- `ddf-tools store uuid generate --count N` only returns fresh UUIDs, without touching any file (see `ddf-tools-store`).

Rewrite local files with `bulk uuid`; just obtain UUIDs with `store uuid generate`.
