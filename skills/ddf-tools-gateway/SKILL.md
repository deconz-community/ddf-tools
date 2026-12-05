---
name: ddf-tools-gateway
description: Drive a deCONZ gateway with the ddf-tools CLI. Use to inspect or change lights, sensors, groups, scenes, devices, alarm systems, rules, schedules or gateway config, or when the user mentions deCONZ, Phoscon, ConBee or RaspBee.
metadata:
  min-cli-version: "2.0.0"
---

Every gateway operation goes through `ddf-tools gateway <module> <command>` (alias `gw`). The CLI is the source of truth: discover commands from its catalogue rather than from memory. Saved gateway profiles (`auth list`, `switch`, `logout`, and `token`, which prints the API key) live in the `ddf-tools` skill.

## 1. Check the CLI

Run `ddf-tools --version`. If it is missing or older than `min-cli-version`, give the human this command to run, and wait:

```bash
npm install -g @deconz-community/cli
```

If `min-cli-version` is `next`, this skill describes a CLI release that is not published yet: tell the human, then check every command with `--help` before running it.

## 2. Check authentication

Run `ddf-tools auth status --json`. It diagnoses every gateway profile (`ok`, `invalid_api_key`, `bridge_id_mismatch`, `unreachable`) and names the default one.

- No usable profile: ask the human to run `ddf-tools auth login` in their own terminal. API keys stay out of the conversation; the CLI reads secrets only from a prompt, `--*-stdin` or `DDF_*` environment variables.
- Several profiles: target one with `-g <profile>` (`--gateway`, anywhere after `gateway`). Ask the human which gateway they mean when it is ambiguous.

## 3. Discover the command

1. `ddf-tools gateway --help --json`: every module and command, with its description and `destructive` flag.
2. `ddf-tools gateway <module> <command> --help --json`: the endpoint, `arguments` (path parameters, in path order), `options` (query parameters and scalar body fields) and `body`, the JSON Schema of `--body`.

Objects and arrays go through `--body <json|@file|->`; scalar flags are merged on top of it.

When no generated command fits, use the escape hatch. It takes a raw path (after `/api/<key>`, which the CLI adds) or a named endpoint, and always prints JSON:

```bash
ddf-tools gateway api GET /lights/3
ddf-tools gateway api light.setState --param id=3 --body -
```

## 4. Run it

Always pass `--json`. stdout carries only data; warnings go to stderr.

| Exit code | Meaning                                                                                          | What to do                                                                      |
| --------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| 0         | Success                                                                                          | Read stdout.                                                                    |
| 1         | Generic failure                                                                                  | Report the error to the human.                                                  |
| 2         | Usage: bad flags, validation, ambiguous name, missing `--yes`, read-only refusal                 | Fix the call, or ask the human (see below).                                     |
| 3         | Authentication                                                                                   | Back to step 2.                                                                 |
| 4         | Not found                                                                                        | Re-check the id with a list command.                                            |
| 5         | Network or timeout                                                                               | Report it; the gateway may be offline.                                          |
| 6         | Partial success                                                                                  | Some changes were applied: report both what succeeded and what failed (`hint`). |
| 7         | Watch condition not met: the `--timeout` or `--count` bound was reached before `--until` matched | Tell the human nothing matching happened; do not guess why.                     |

On failure, stderr holds `{ "error": { kind, code, message, hint } }`. Follow `hint`: it names a concrete next action.

## Watching the gateway

`ddf-tools gateway <module> watch [ids…]` (on `light`, `sensor`, `group`, `alarm-system`) prints a snapshot of the matching resources, then every event the gateway pushes about them. `ddf-tools gateway watch` prints the raw event stream of the whole gateway, with no snapshot. Watching is allowed in read-only mode.

1. Pick the narrowest watch: a module, ids, `--device <mac>` (all resources of one physical device) or `--event added,changed,deleted`. Use `gateway watch` only when you do not know which resource will move.
2. Always pass `--json` and a bound: `--timeout <duration>` (60s at most) or `--count <n>`, even with `--until`. Without one, the command never returns. Add `--merged` to get the full resource after each event instead of the raw diff.
3. To observe a physical action (a button press, a door opening): start the watch first, then ask the human to act, then read the output. Run the watch in the background if your tools allow it; otherwise tell the human how long the timeout gives them before you start.
4. Exit code 5 or a snapshot with `"resync": true` means events may have been lost: say so instead of drawing conclusions.
5. To wait for one specific event (a button press, a door opening), add `--until "<path><op><value>"` to the watch, e.g. `--until "state.buttonevent=1002|2002"`. The path is relative to the event, not the resource, and the snapshot is never tested: to wait for a _state_ (a light being on), run `get` first. Repeat `--until` to require several conditions on the same event. Operators: `=`, `!=`, `<`, `<=`, `>`, `>=`, or a bare path for "field present". Always keep `--timeout`. Exit `0` means the condition was met, and the last line is the event that met it. Exit `7` means the bound was reached first: tell the human nothing matching happened, do not guess why.

## Resource names

Commands accept an id, an exact `uniqueid`, an exact name (case-insensitive) or a part of a single name; a device takes its `uniqueid`. Prefer ids and `uniqueid`s from a previous list call. When the CLI exits 2 with `candidates` in the error, show them to the human and let them choose. Destructive commands require an exact match.

## Destructive commands

Commands with `destructive: true` in the catalogue fail with exit code 2 without `--yes` outside a terminal. Add `--yes` only after the human has explicitly confirmed that specific action in this conversation.

## Read-only mode

When the human asks you only to look, run with `--read-only` (or `DDF_READ_ONLY=1`). Every remote write then fails with exit code 2 and `kind: "policy"`.

## deCONZ concepts

For lights vs groups vs scenes, `state` vs `config`, and devices vs resources, read [reference.md](reference.md).
