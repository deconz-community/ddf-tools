---
"@deconz-community/cli": patch
---

`ddf-tools --help | head` and other commands piped to a reader that stops early now exit quietly instead of crashing with an `EPIPE` error.
