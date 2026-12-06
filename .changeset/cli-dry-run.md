---
"@deconz-community/cli": minor
---

Add `--dry`: a command prints the HTTP request it would send (method, URL, headers, body) instead of sending it, then stops. When the command needs that request's response to go on, a warning says only the first request is shown (`complete: false` in JSON). Secrets are redacted in this output.
