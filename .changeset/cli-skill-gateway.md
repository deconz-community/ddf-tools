---
"@deconz-community/cli": major
---

Add the `ddf-tools-gateway` agent skill, next to `ddf-tools` and `ddf-tools-store` in the same plugin: it teaches an agent to drive a deCONZ gateway with `ddf-tools gateway` (checking the CLI and the gateway profile, discovering commands from `gateway --help --json`, exit codes, resource names, `--yes`, `--read-only` and the `gateway api` escape hatch), with a reference on deCONZ concepts. The `ddf-tools` skill now covers gateway profiles under `auth` and points to it.
