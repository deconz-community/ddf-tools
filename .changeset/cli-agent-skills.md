---
"@deconz-community/cli": major
---

Add agent skills for the CLI, published from the repository rather than in the npm package: `ddf-tools` (DDF files, store accounts, gateway profiles, settings), `ddf-tools-store` (everything under `store`) and `ddf-tools-gateway` (everything under `gateway`). Install them in Claude Code with `/plugin marketplace add deconz-community/ddf-tools` then `/plugin install ddf-tools@ddf-tools`, or in other agents with `npx skills add deconz-community/ddf-tools`. Each skill names the oldest CLI it needs in `metadata.min-cli-version`, so the agent can offer an update after `ddf-tools --version`.
