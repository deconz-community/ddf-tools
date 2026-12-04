---
"@deconz-community/cli": major
---

`auth` now manages gateway profiles by default; `--store` keeps managing store accounts. A gateway profile is identified by the gateway's bridge ID, named after the gateway (or `--name`), and saved in `config.json` (mode 0600) with its URL and API key; the default gateway profile is independent of the default store account.

`auth login` without `--url` searches on a terminal (SSDP for about 3 s, then the usual local addresses, and the Phoscon discovery service only with `--phoscon`) and lets you choose; without a terminal, `--url` is required. The API key comes from `--api-key-stdin`, else the Phoscon password (`--password-stdin` or asked), else by unlocking the gateway in Phoscon (“Authenticate app”) while the CLI retries every 2 s for 60 s; it is named `ddf-tools#<hostname>`. Logging in again to the same gateway updates its profile. `auth list` works offline, `auth status` diagnoses every gateway (`ok`, `invalid_api_key`, `bridge_id_mismatch`, `unreachable`) with its versions and fails only when the default one does, `auth switch -g <profile>` changes the default, `auth logout` revokes the key on the gateway before removing the profile (`--local-only` to skip), and `auth token` prints the key. No secret is accepted as an argument.

The new global `-g, --gateway <profile>` flag, then `DDF_GATEWAY_URL` with `DDF_GATEWAY_API_KEY` (both or neither), then `DDF_GATEWAY`, then the default profile select the gateway. The environment is never written to `config.json`. `auth` without `--store` no longer asks for `--store`.
