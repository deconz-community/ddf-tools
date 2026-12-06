---
"@deconz-community/cli": minor
---

API keys and tokens are now replaced with `<redacted>` in errors and warnings: the gateway's API key was visible in the URLs they quote. `--show-secrets`, now accepted by every command, prints them as they are, in errors, warnings and the `--dry` output.
