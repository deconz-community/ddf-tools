---
"@deconz-community/cli": patch
---

`ddf-tools` starts more than twice as fast: `ddf-tools --help` went from 1.2 s to 0.45 s on a Raspberry Pi 4. Every dependency now ships in the bundle, so installing the CLI no longer pulls any package. Node also keeps the compiled code on disk to reuse it on later runs.
