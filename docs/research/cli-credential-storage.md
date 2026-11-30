# Credential storage in reference CLIs (Issue #154)

Research date: 2026-11-30 · Parent map: #150 · Feeds: #156 (auth model & login commands)

## Question

How do `gh` (GitHub CLI) and one or two comparable CLIs store and resolve
credentials: config file, OS keyring, environment variables, precedence
order, multiple hosts, default host, CI / headless usage, and the behaviour
of `auth status` / `switch` / `logout`? Which Node.js keyring libraries
exist, and how well do they work on headless Linux / Raspberry Pi arm64
(no Secret Service on D-Bus)?

## Summary

- **gh** stores accounts per host in `$GH_CONFIG_DIR/hosts.yml` (mode
  `0600`). By default it stores the token in the OS keyring (service
  `gh:<host>`) and **falls back to plaintext `hosts.yml` without asking**
  when the keyring is unavailable. Resolution order: **env var → plaintext
  `oauth_token` in hosts.yml → keyring**. Env tokens are read-only
  overrides: `auth login/switch/logout` refuse to act while one is set.
  The default host is `GH_HOST`, else the only host in hosts.yml, else
  `github.com`. Several accounts can share a host; one of them is active.
- **doctl** uses named **contexts** in a single plaintext `config.yaml`.
  It has no keyring. `DIGITALOCEAN_ACCESS_TOKEN` / `--access-token` only
  override the `default` context, and `--context` / `DIGITALOCEAN_CONTEXT`
  select a context for a single command.
- **npm** keeps credentials in plaintext ini `.npmrc` files, with **auth
  keys required to be scoped to a registry URL**
  (`//host/:_authToken=…`). `${ENV_VAR}` interpolation is the CI pattern.
  It has no keyring.
- **Node keyring libraries:** `keytar` is **archived** (last release 7.9.0,
  Feb 2022). **`@napi-rs/keyring`** (2.1.2, Oct 2026, active) is the
  maintained replacement. It ships prebuilt `linux-arm64-gnu` binaries and,
  on Linux, falls back silently from Secret Service to the **kernel
  keyutils** store. A test on this Raspberry Pi (Debian 13, aarch64,
  session D-Bus present but no `org.freedesktop.secrets`) showed the
  following. The explicit `secret-service` store fails. The default
  (`auto`) store "works" through keyutils, and the secret survives across
  processes, but per the library docs keyutils is **in-memory and lost on
  reboot**. On the same Pi, `gh` itself had fallen back to plaintext
  `hosts.yml`.
- **What this means for ddf-tools:** headless Pis are a primary target, so
  a keyring cannot be the only store. A gh-like design fits: a plaintext
  `0600` file as the dependable store, an optional keyring that is only used
  when a *persistent* backend (Secret Service / macOS / Windows) is actually
  available, and env vars as non-persistent overrides that win over
  everything. The design decisions belong to #156.

## 1. GitHub CLI (`gh`)

Sources: `cli/cli` at commit `aec3808`
([internal/config/config.go][gh-config],
[internal/keyring/keyring.go][gh-keyring],
[pkg/cmd/auth][gh-auth]), `cli/go-gh` [pkg/auth/auth.go][gogh-auth] and
[pkg/config/config.go][gogh-config], plus `gh help environment` and
`gh auth <cmd> --help` from gh 2.103.3.

### Files

- Config directory: `GH_CONFIG_DIR`, else `$XDG_CONFIG_HOME/gh`, else
  `%AppData%/GitHub CLI` on Windows, else `~/.config/gh`
  (`gh help environment`).
- There are two files. `config.yml` holds preferences and `hosts.yml`
  holds accounts ([gogh-config] lines 252/256). Both are written with mode
  `0600` ([gogh-config] line 358).
- `hosts.yml` layout: `hosts.<host>.user` is the active user,
  `hosts.<host>.users.<login>` is the known accounts (with
  `oauth_token` per user only when stored insecurely), and
  `hosts.<host>.oauth_token` is a copy of the active user's token, but
  only in insecure mode. `git_protocol` is per host ([gh-config]
  `login`, `setActiveCredential`).

### Keyring

- gh uses `zalando/go-keyring`, wrapped with a **60 s timeout** on
  set/get/delete ([gh-keyring]). On Linux, go-keyring talks only to the
  **Secret Service over D-Bus** and expects a `login` collection to exist
  ([go-keyring README][go-keyring]). It has no other Linux backend.
- Service name `gh:<hostname>`. The account is the GitHub login, and an
  **empty account `""` holds the active token** for the host
  ([gh-config] `keyringServiceName`, `setActiveCredential`).
- Login (`AuthConfig.login`): if secure storage is on (the default), gh
  tries `keyring.Set("gh:<host>", user, token)`. **If that fails, it
  writes the token to `hosts.yml` and reports `insecureStorageUsed`**.
  `--insecure-storage` forces plaintext. The help text says: "If a
  credential store is not found or there is an issue using it gh will
  fallback to writing the token to a plain text file."

### Token resolution (precedence)

`AuthConfig.ActiveToken(host)` ([gh-config] lines 336–372) works in this
order:

1. **Env vars**, via go-gh `TokenFromEnvOrConfig` ([gogh-auth] lines 58–100):
   - `github.com`, `*.ghe.com` and `github.localhost` use `GH_TOKEN`, then
     `GITHUB_TOKEN`.
   - Any other host (GHES) uses `GH_ENTERPRISE_TOKEN`, then
     `GITHUB_ENTERPRISE_TOKEN`.
   - There is no per-host env var for multiple GHES hosts. One enterprise
     token applies to every non-github.com host.
2. **Plaintext** `hosts.<host>.oauth_token` in hosts.yml.
3. **Active user's** credential (`TokenForUser`): keyring `gh:<host>/<user>`,
   then the refreshable-credential slot, then plaintext per-user
   `oauth_token`.
4. The legacy unkeyed keyring entry `gh:<host>/""`.

Third-party tools that use go-gh `TokenForHost` read env and config
directly, and shell out to `gh auth token --secure-storage --hostname <h>`
to reach the keyring ([gogh-auth] lines 36–53, 102–109). So the keyring is
reached only through the gh binary.

### Default host, multiple hosts, multiple accounts

- `DefaultHost()` ([gogh-auth] lines 141–157) returns `GH_HOST` if set.
  Otherwise, if hosts.yml has **exactly one** host, it returns that host.
  Otherwise it returns `github.com`. gh has **no persisted "default host"
  setting**. When several hosts are configured, the host comes from the
  git remote, `--hostname` or `GH_HOST`.
- Host names are lowercased before lookup and storage ([gh-auth]
  `login/login.go` line ~221).
- Several accounts per host are supported. `users` lists them and `user`
  marks the active one ([gh-config] `UsersForHost`, `activateUser`).

### Command behaviour

- **`auth login`** refuses when an env token is in effect. It prints "The
  value of the GH_TOKEN environment variable is being used for
  authentication. To have GitHub CLI store credentials instead, first clear
  the value from the environment." and exits with an error
  ([gh-auth] `login/login.go` lines 223–227). `--with-token` reads a PAT
  from stdin, which is the scriptable path.
- **`auth status`** lists every known host and account, marks the active
  one, and validates each token against the API. It shows the token
  source: the env var name, the path to `hosts.yml` for plaintext tokens,
  or `keyring`. For an env token it fetches the login from the API, since
  no login is stored ([gh-auth] `status/status.go` lines 459–500). It exits
  `1` on any auth problem, except that `--json` always exits `0`. Its
  other flags are `--active`, `--show-token` and `--hostname`.
- **`auth switch`** changes the active account for a host. It is automatic
  when the host has two accounts and otherwise needs `--user` or a prompt.
  It is refused when the active token comes from an env var
  (`SwitchUser` checks the source; [gh-auth] `switch/switch.go`
  line 159). Implementation: it clears the host-level active slots, then
  copies the user's token into keyring `gh:<host>/""` or into
  `hosts.<host>.oauth_token`, keeping whichever storage form the token was
  in, and rolls back on failure ([gh-config] lines 591–743).
- **`auth logout`** deletes the account locally (keyring entries plus the
  config keys). If other accounts remain on the host, it auto-activates
  one of them. It is refused while an env token is set. **It does not
  revoke the token server-side**, and the help points to the GitHub
  settings page instead ([gh-config] `logout`, lines 666–689; `gh auth
  logout --help`).
- **`auth token`** prints the token for the default host and active user,
  or for `--hostname` / `--user`. It is the bridge other tools use.

### CI / headless

The documented path is env vars: "This method is most suitable for
'headless' use of gh such as in automation". In Actions, the pattern is
`GH_TOKEN: ${{ github.token }}` (`gh auth login --help`). Env tokens take
precedence over everything and are never written to disk.
`GH_PROMPT_DISABLED` disables prompts, and `GH_CONFIG_DIR` isolates the
config.

## 2. DigitalOcean `doctl` (named contexts)

Sources: `digitalocean/doctl` [README][doctl-readme],
[commands/auth.go][doctl-auth], [commands/command_config.go][doctl-cmdcfg],
[commands/config_file.go][doctl-cfgfile].

- **Store:** a single plaintext YAML file. Locations: Linux
  `$XDG_CONFIG_HOME/doctl/config.yaml` or `~/.config/doctl/config.yaml`,
  macOS `~/Library/Application Support/doctl/config.yaml`, Windows
  `%APPDATA%\doctl\config.yaml`. The `default` context's token is the
  top-level `access-token`, and named contexts live under
  `auth-contexts.<name>`. The current context is the `context` key. There
  is **no keyring**.
- **Contexts:** `doctl auth init|login --context <name>` creates one,
  `auth switch --context <name>` sets the persisted current context,
  `auth list` marks `(current)`, `auth remove --context <name>` deletes one
  (without changing the selection), and `auth token` prints the token.
  Context names are lowercased ([doctl-auth] line 191).
- **Per-command override:** the global `--context <name>` flag or
  `DIGITALOCEAN_CONTEXT`.
- **Env token precedence:** `--access-token` / `DIGITALOCEAN_ACCESS_TOKEN`
  **apply only to the `default` context**. They take precedence over the
  saved token, are never written to the file (except by `auth init`, which
  exists to save one), and have no effect when another context is selected.
  The README suggests `doctl --context default --access-token …` to force
  them ([doctl-readme] lines ~401–403).
- `config_file.go` notes that it guards against "a token exported for one CI
  job becom[ing] a durable plaintext file", so writes are restricted to
  explicit save commands ([doctl-cfgfile] line ~40).
- Running bare `doctl` shows the active account and whether its token came
  from the file or the environment.

## 3. npm (`.npmrc`)

Sources: npm docs [`npmrc`][npmrc], [`npm login`][npm-login],
[`npm logout`][npm-logout].

- **Store:** ini files layered by priority: project `.npmrc`, then user
  `~/.npmrc` (or `userconfig`), then global `$PREFIX/etc/npmrc`, then
  builtin. CLI flags and `npm_config_*` env vars override the files. There
  is no keyring.
- **Host scoping:** `_auth`, `_authToken`, `username`, `_password`,
  `certfile` and `keyfile` **must be prefixed by a registry URI fragment**,
  for example `//registry.npmjs.org/:_authToken=…`, "to ensure npm will
  never send credentials to the wrong host". Many registries can coexist.
  Scopes map to registries with `@scope:registry=…`. The default host is
  the `registry` setting.
- **CI:** commit an `.npmrc` containing `//host/:_authToken=${NPM_TOKEN}`.
  `${VAR}` is interpolated from the env, so the file holds no secret.
- **login / logout:** `npm login` writes the token to the user `.npmrc`.
  For token registries, `npm logout` **asks the server to invalidate the
  token** ("everywhere you're using it"), then removes it locally. This is
  the opposite of `gh auth logout`, which only forgets the token locally.

## 4. Node.js keyring libraries

| Library | Status | Linux backend | arm64 prebuilt |
|---|---|---|---|
| [`keytar`][keytar] (atom/node-keytar) | **Archived** on GitHub; last npm release 7.9.0 (2022-02-17) | libsecret (Secret Service), needs `libsecret-1-dev` to build | Not maintained, so it effectively needs a source build |
| [`@napi-rs/keyring`][napi-keyring] (Brooooooklyn/keyring-node) | Active: 2.1.2 (2026-10-19), last push 2026-11-24; binding for Rust `keyring-core`; "100% compatible node-keytar alternative" | Secret Service (D-Bus, pure-Rust crypto, vendored), **silent fallback to kernel keyutils** | Yes: `linux-arm64-gnu`, `linux-arm64-musl`, `linux-arm-gnueabihf`, `riscv64`, plus macOS, Windows and FreeBSD |
| [`cross-keychain`][cross-keychain] | 2.0.0 (2026-11-08); wrapper with `@napi-rs/keyring` as an optional dependency | Delegates to `@napi-rs/keyring` | Through `@napi-rs/keyring` |

`@napi-rs/keyring` details (from its README):

- On Linux, the constructor option
  `{ linux: { store: 'secret-service' | 'keyutils' } }` pins a backend and
  throws if that backend is unavailable. Without the option, the library
  tries Secret Service and **silently** falls back to keyutils.
- Keyutils "is completely in-memory and will not persist across reboots".
  The README advises preferring `secret-service` for credentials that must
  survive a restart.
- Errors carry a stable `code`: `NoStorageAccess` (locked or denied),
  `PlatformFailure` (for example no D-Bus session), and so on.

### Test on this Raspberry Pi

Environment: Debian 13 (trixie), `aarch64`, kernel 6.18 rpt. A session bus
exists (`DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus`), but no
process provides `org.freedesktop.secrets` and no gnome-keyring is
installed. I installed `@napi-rs/keyring@2.1.2` with npm, which pulled
`@napi-rs/keyring-linux-arm64-gnu` and needed no build.

| Store option | Result |
|---|---|
| default (`auto`) | set/get/delete OK, through the keyutils fallback |
| `secret-service` | `GenericFailure`: "DBus error: The name org.freedesktop.secrets was not provided by any .service files" |
| `keyutils` | set/get/delete OK |
| `auto` with `DBUS_SESSION_BUS_ADDRESS` unset | OK (keyutils) |
| keyutils secret read from a new process, from a new session (`setsid`), and from a `systemd-run --user` unit | All three read it back. It is **not** persistent across reboot (per the docs; reboot not tested) |

On the same machine, `gh auth status` reports
`Logged in to github.com account … (/home/zorim/.config/gh/hosts.yml)`.
gh fell back to plaintext because go-keyring has no backend other than
Secret Service.

**Takeaways:**

- On a typical headless Pi (Raspberry Pi OS Lite, Debian server) a
  persistent keyring is not available out of the box.
- `@napi-rs/keyring`'s silent keyutils fallback is a trap for a login
  command. The token would appear saved, then disappear after a reboot.
  Pin `store: 'secret-service'` on Linux and treat failure as "no keyring",
  which means falling back to the file the way gh does.
- Installing gnome-keyring on a headless box is not enough. The `login`
  collection must also be created and unlocked, which normally requires a
  desktop session, so this is not a realistic default.

## 5. Patterns relevant to ddf-tools #156

These are inputs to the decision, not decisions.

| Concern | gh | doctl | npm |
|---|---|---|---|
| Persistent store | keyring, fallback `hosts.yml` 0600 | `config.yaml` | `.npmrc` |
| Unit of identity | host → accounts (one active) | named context | registry URL |
| Default | `GH_HOST` → sole host → github.com | persisted `context` | `registry` setting |
| Per-command select | `--hostname`, git remote | `--context`, `DIGITALOCEAN_CONTEXT` | `--registry`, scope |
| Env override | `GH_TOKEN` / `GH_ENTERPRISE_TOKEN`, highest priority, never saved | `DIGITALOCEAN_ACCESS_TOKEN`, `default` context only | `${VAR}` in file, `npm_config_*` |
| Mutations while an env token is set | refused with an explanatory message | `auth init` saves it; others ignore | n/a |
| Logout | local only, no revoke | `auth remove`, local | revokes server-side |

Points to carry into #156:

- doctl's **named contexts** fit "several named gateways plus a default"
  more closely than gh's host-keyed model. A deCONZ gateway is identified
  by a user-chosen name more than by its host (IPs change, and there may be
  proxies).
- deCONZ API keys can be revoked by the gateway
  (`DELETE /api/<apikey>/config/whitelist/<username2>`,
  `deconz-rest-plugin/rest_configuration.cpp` line 2312), so an npm-style revoking
  logout is possible. Whether that should be the default is a #156
  decision.

[gh-config]: https://github.com/cli/cli/blob/aec38089147ae38264668843fa6126022c56a0e4/internal/config/config.go
[gh-keyring]: https://github.com/cli/cli/blob/aec38089147ae38264668843fa6126022c56a0e4/internal/keyring/keyring.go
[gh-auth]: https://github.com/cli/cli/tree/aec38089147ae38264668843fa6126022c56a0e4/pkg/cmd/auth
[gogh-auth]: https://github.com/cli/go-gh/blob/trunk/pkg/auth/auth.go
[gogh-config]: https://github.com/cli/go-gh/blob/trunk/pkg/config/config.go
[go-keyring]: https://github.com/zalando/go-keyring#linux-and-bsd
[doctl-readme]: https://github.com/digitalocean/doctl/blob/main/README.md
[doctl-auth]: https://github.com/digitalocean/doctl/blob/main/commands/auth.go
[doctl-cmdcfg]: https://github.com/digitalocean/doctl/blob/main/commands/command_config.go
[doctl-cfgfile]: https://github.com/digitalocean/doctl/blob/main/commands/config_file.go
[npmrc]: https://docs.npmjs.com/cli/configuring-npm/npmrc
[npm-login]: https://docs.npmjs.com/cli/commands/npm-login
[npm-logout]: https://docs.npmjs.com/cli/commands/npm-logout
[keytar]: https://github.com/atom/node-keytar
[napi-keyring]: https://github.com/Brooooooklyn/keyring-node
[cross-keychain]: https://github.com/magarcia/cross-keychain
