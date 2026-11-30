# Usages actuels de `rest-client` et `store-api-client` (issue #153)

Research date: 2026-11-30 — sources: the source code of this repo at `origin/main`
(`539c77ec`), the local clone of `deconz-community/ddf-tools-action` (`ec7a543`,
2026-11-30), and the npm registry (`registry.npmjs.org`). Part of #150.

## Question

Who consumes `@deconz-community/rest-client` and `@deconz-community/store-api-client`
(toolbox, CLI, `ddf-tools-action`), which functions and types do they use, where do
axios and ts-results-es show up, and what would break with an API change?

## Summary

- **`rest-client` (deCONZ gateway client) has exactly one consumer: `apps/toolbox`.**
  It is `private: true`, ignored by changesets, has no working build script (all
  build scripts are renamed `old_*`), and is **not on npm** (registry returns
  "Not found"). The toolbox consumes it straight from source via a Vite/TS path
  alias. Any API change only has to be fixed inside the monorepo, in the toolbox.
- **`store-api-client` (DDF store client) has three consumers: `apps/toolbox`,
  `packages/cli` and `ddf-tools-action`.** It is public, published on npm as
  `0.1.0` (only version, published 2026-11-08). The action is the only consumer
  outside the monorepo and depends on `^0.1.0` from npm, so it is the one
  consumer a breaking change can silently hurt (semver `0.x`: a `0.2.0` would not
  be picked up by `^0.1.0`, a `0.1.x` would).
- **axios and ts-results-es are rest-client-only concerns.** `store-api-client` has
  zero runtime dependencies (plain `fetch`). axios is imported in
  `rest-client` and once in the toolbox (a dead composable); ts-results-es is
  imported only in `rest-client`, but its `Result` API (`isOk`, `isErr`, `unwrap`,
  `unwrapErr`, `.value`, `.error`) leaks into ~10 toolbox files through
  `RequestResultForAlias` / `FindGatewayResult`.

## Package state

| Package | Version | `private` | On npm | Changesets | How consumers resolve it |
| --- | --- | --- | --- | --- | --- |
| `@deconz-community/rest-client` | 0.1.0 | `true` (`packages/rest-client/package.json:4`) | No (registry: Not found) | ignored (`.changeset/config.json:12`) | toolbox source alias (`apps/toolbox/vite.config.ts:29-31`, `apps/toolbox/tsconfig.json:11`) |
| `@deconz-community/store-api-client` | 0.1.0 | not set (public, `access: public`) | Yes, `latest: 0.1.0`, created 2026-11-08 | released (CHANGELOG `0.1.0`: "Publish the typed store API client and route CLI uploads through the new store API") | toolbox source alias (`apps/toolbox/vite.config.ts:33-35`), CLI source alias bundled inline (`packages/cli/vite.config.ts:40`, not in `external`), action via npm `^0.1.0` bundled into committed `dist/index.mjs` |

Notes:

- `rest-client` `package.json` still advertises `dist/rest-client.{cjs,mjs,d.ts}`
  that no script produces; only `lint`/`test` scripts are live.
- `rest-client` depends on `@deconz-community/ddf-bundler` (`decode`, used in
  `src/gateway/endpoints.ts:1`), `axios ^1.21.0`, `ts-results-es ^7.1.0`, `zod ^4.6.7`.
- `store-api-client` has only devDependencies; `fetch` can be injected via
  `StoreClientOptions.fetch` (`packages/store-api-client/src/client.ts:11-16`).
- `@deconz-community/cli` is published (`1.22.1`); because the store client is
  bundled into its output, CLI users are not affected by store-api-client npm
  releases, only by CLI releases.

## `store-api-client` consumers

Public surface: `packages/store-api-client/index.ts` re-exports `src/client.ts`
(types, `StoreApiError`, `createStoreClient`, `createStoreAccountClient`,
`searchBundles`, `getBundle`, `getBundleVersions`, `downloadBundle`,
`generateDdfUuids`, `signBundle`, `deprecateBundle`, `uploadBundles`).

### `packages/cli`

| File:line | Imports | Usage |
| --- | --- | --- |
| `packages/cli/src/upload.ts:5-9` | `createStoreClient`, `uploadBundles`, `StoreUploadState` | `createStoreClient({ url, token, fetch })` (`:68`), `uploadBundles(client, files, state)` in batches of 100 (`:94`); reads `results[].success/id/file/error.message`; builds download URL `v1/bundles/:id/download` by hand |
| `packages/cli/src/bundle.ts:14-18` | `createStoreClient`, `uploadBundles`, `StoreUploadState` | `createStoreClient({ url, token })` (`:557`), `uploadBundles` by chunks of 10 (`:567`); reads `success`, `id`, `file`, `error.message` |
| `packages/cli/src/bulk.ts:5` | `createStoreClient`, `generateDdfUuids` | `generateDdfUuids(client, n)` (`:97`), reads `.uuids[index]` (`:101`) |

### `ddf-tools-action` (separate repo, npm `^0.1.0`)

| File:line | Imports | Usage |
| --- | --- | --- |
| `src/auto.ts:5` | `createStoreClient`, `generateDdfUuids` | `createStoreClient({ url, token })` (`:64`), `generateDdfUuids(client, n)` (`:68`), reads `.uuids[index]` (`:90`) |
| `src/uploader.ts:8` | `createStoreClient`, `uploadBundles` | `createStoreClient({ url, token })` (`:75`); calls `GET {url}/health` with raw `fetch`, outside the client (`:81`); `uploadBundles(client, group, status)` by groups of 10 (`:105`); branches on `result.success`, `result.id`, `result.file`, `result.error.code === "bundle_hash_already_exists"`, `result.error.message` (`:107-117`) |

### `apps/toolbox`

| File:line | Imports | Usage |
| --- | --- | --- |
| `apps/toolbox/src/lib/store-api.ts:1-19` | `createStoreClient`, `deprecateBundle`, `downloadBundle`, `getBundle`, `getBundleVersions`, `searchBundles`, `signBundle`, `uploadBundles` + types `BundleDetail`, `BundleSignatureState`, `BundleSignatureResult`, `BundleDeprecationResult`, `BundleVersionsResult`, `StoreBundleUploadResult`, `StoreUploadState`, `SearchBundlesResult`, `StoreClient` | Thin wrappers (`createToolboxStoreClient`, `searchStoreBundles` mapping camelCase filters to `has_key` / `show_deprecated` strings, etc., `:43-97`); re-exports the types (`:21-30`); hand-builds the download URL `v1/bundles/:id/download` (`:99`) |
| `apps/toolbox/src/machines/store.ts:2-9` | `createStoreAccountClient`, `createStoreClient`, `searchBundles`, `StoreAccountClient`, `StoreClient`, `StoreProfile` | Connect check `searchBundles(storeClient)` (`:67-68`), `createStoreAccountClient({ url })` (`:69`), `getProfile` (`:72`), `login` (`:96`), `logout` (`:112`) |
| `apps/toolbox/src/lib/store-tokens.ts:2` | `CreatedStoreApiToken`, `StoreApiToken` | `listTokens`, `createToken`, `revokeToken` (`:21`, `:34`, `:45`) via a structural interface |
| `apps/toolbox/src/composables/useStore.ts:1` | `PublicStoreUser` | `api.getUserByPublicKey` (`:66`) |
| `apps/toolbox/src/pages/store/upload.vue:3` | `StoreUploadState` | |
| `apps/toolbox/src/lib/store-tokens.test.ts:2` | `CreatedStoreApiToken`, `StoreApiToken` | test |

Account-client methods called through `store.api` (typed `StoreAccountClient`):
`avatarUrl` (`components/user-avatar.vue:26`), `requestPasswordReset`
(`components/btn/btn-login.vue:33`), `confirmPasswordReset`
(`pages/store/user/me/password-reset.vue:68`), `register` / `verifyEmail`
(`pages/store/user/me/register.vue:77`, `:99`), `uploadAvatar` / `deleteAvatar` /
`updateProfile` (`pages/store/user/me/settings.vue:101`, `:112`, `:126`),
`getUserById` (`pages/store/user/[user]/index.vue:15`). The toolbox is the
only consumer of `createStoreAccountClient`; all 16 of its methods are used.

Not used by anyone: `StoreApiError` by name (consumers only `catch` generic
errors and read `.message`), `StoreClient.request` directly, the `origin` option.

## `rest-client` consumer: `apps/toolbox` only

Public surface (`packages/rest-client/index.ts`): `export *` from `core/helpers`,
`discovery`, `gateway`, `websocket`, plus `endpoints`. `core/errors`,
`core/types` and `gateway/parameters` are not re-exported.

### Imports per file

| File:line | Imports |
| --- | --- |
| `apps/toolbox/src/machines/gateway.ts:1-10`, `:16` | types `EndpointAlias`, `ExtractParamsForAlias`, `ExtractResponseSchemaForAlias`, `FindGatewayResult`, `GatewayClient`, `RequestResultForAlias`, `ResponseWatcher`, `ResponseWatcherParam`; values `findGateway`, `websocketSchema` |
| `apps/toolbox/src/machines/discovery.ts:1` | `gatewayClient` |
| `apps/toolbox/src/composables/useGateway.ts:1-5` | `EndpointAlias`, `ExtractParamsForAlias`, `RequestResultForAlias` |
| `apps/toolbox/src/pages/gateway/[gateway]/tools/rest-client.vue:2`, `:4` | `EndpointAlias`, `RequestResultForAlias`, `endpoints` |
| `apps/toolbox/src/components/form/input-rest-client-param.vue:2` | `ParameterDefinition` |
| `apps/toolbox/src/components/btn/btn-gateway-edit-name.vue:2` | `getParamZodSchema` |
| `apps/toolbox/src/components/form/form-gateway-credentials.vue:2-3` | `ExtractParamsForAlias`, `findGateway` |
| `apps/toolbox/src/components/chip/chip-ddf-policy.vue:2` | `ExtractResponseSchemaForAlias` |
| `apps/toolbox/src/pages/gateway/[gateway]/settings/devices/ddf.vue:2` | `RequestResultForAlias` |
| `apps/toolbox/src/pages/gateway/[gateway]/device/[device].vue:3` | `DDFDescriptor` — **does not exist in rest-client** (stale import) |
| `apps/toolbox/src/composables/useGatewayScanner.ts:3` | `GatewayResponse` — **does not exist in rest-client** (stale import; composable is only referenced from `auto-imports.d.ts`, i.e. dead code) |

### How the toolbox uses rest-client internals

- **Client + request:** `gatewayClient({ address, apiKey })` returns
  `{ request, addResponseWatcher, removeResponseWatcher, address, apiKey }`
  (`packages/rest-client/src/gateway/index.ts:46-415`). The toolbox calls
  `gateway.request(alias, params)` from the gateway machine
  (`machines/gateway.ts:247`, `:285`, `:291`, `:324`) and from discovery
  (`machines/discovery.ts:64`, `:80-85`). Components go through
  `useGateway().fetch(alias, params)` (`composables/useGateway.ts:15`), which sends
  a request event to the machine. `request` returns an **array** of
  ts-results-es `Result`s (`RequestResultForAlias`), not a single value.
- **Endpoint aliases (14 of 53 used):** `discover`, `getConfig`, `updateConfig`,
  `createAPIKey`, `deleteAPIKey`, `createChallenge`, `getDevices`, `getDevice`,
  `setDeviceDDFPolicy`, `getDDFBundleDescriptors`, `downloadDDFBundleDecoded`,
  `uploadDDFBundle`, `findSensor`, `getSensorFindResult`. Types like
  `ExtractResponseSchemaForAlias<"getDevice">["ddf_policy"]` (`chip-ddf-policy.vue:5`)
  and `<"getDDFBundleDescriptors">["descriptors"][string]` (`machines/gateway.ts:34`)
  tie toolbox types to the zod response schemas.
- **`endpoints` metadata (generic REST explorer):** `tools/rest-client.vue`
  iterates `Object.entries(endpoints)` and reads `path`, `method`, `category`,
  `name` to build a tree (`:43-70`), then `endpoint.parameters` filtered on
  `knownParam !== "hidden"` (`:96-100`), and renders the `Result[]` with
  `isOk()` / `.error` (`:305-319`). This page is the only consumer that depends
  on the whole `EndpointDefinition` shape (`core/helpers.ts:108-122`), not just
  the typed request.
- **`ParameterDefinition`:** `input-rest-client-param.vue` switches on
  `param.format` (`blob` / `string`), `param.knownParam` (`apiKey`,
  `device/uuid`, `bundle/hash`, `alarmSystem/id`, `hidden`), reads
  `param.description` and `param.sample` (calling it as `sample(gateway)` when it
  is a function, `:25`). Shape defined at `core/helpers.ts:80-104`.
- **`getParamZodSchema`:** `getParamZodSchema("updateConfig", "body").shape.name`
  (`btn-gateway-edit-name.vue:23`) — pulls a zod sub-schema out of an endpoint
  definition to validate a form field; relies on the body schema being a
  `ZodObject` (`gateway/index.ts:417-424`).
- **Response watchers:** the gateway machine registers
  `input.gateway.addResponseWatcher(...)` (`machines/gateway.ts:334-342`) and
  narrows `response` to `ResponseWatcherParam<"uploadDDFBundle">` to refresh
  bundle state after uploads. Watchers receive `{ alias, params, results }`
  (`gateway/index.ts:28-36`).
- **Discovery:** two flavours. `findGateway(URIs, apiKey, expectedBridgeID)`
  (`discovery.ts:32`) is used in `machines/gateway.ts:139` (guards on
  `unwrap().code === "ok" | "invalid_api_key" | "bridge_id_mismatch"` and
  `unwrapErr().code === "unreachable"`, `:408-442`) and in
  `form-gateway-credentials.vue:39-50` (uses `unwrap().gateway`). Network
  discovery uses the `discover` endpoint (Phoscon cloud, `baseURL` override)
  in `machines/discovery.ts:64-90`.
- **WebSocket:** rest-client does **not** open sockets. The toolbox opens its own
  socket with VueUse `useWebSocket` and only uses `websocketSchema()` to parse
  messages via `schema.safeParse(raw)` (`machines/gateway.ts:152-170`).
  `websocketSchema` is built from the light/sensor/group/alarm-system zod
  schemas (`packages/rest-client/src/websocket.ts:1-11`).

## axios and ts-results-es across the monorepo

| Where | axios | ts-results-es |
| --- | --- | --- |
| `packages/rest-client/package.json:65-66` | dependency `^1.21.0` | dependency `^7.1.0` |
| `packages/rest-client/src/gateway/index.ts:12-13`, `:168` | `axios.request(...)` is the only HTTP call | `Err` |
| `packages/rest-client/src/discovery.ts:1`, `:4` | | `Result`, `Err`, `Ok` |
| `packages/rest-client/src/gateway/endpoints.ts:2` | | `Err`, `Ok` (response schemas transform into `Result`s) |
| `packages/rest-client/src/core/helpers.ts:1` | | `Result`, `ResultOkType` (public types) |
| `apps/toolbox/package.json:49`, `:58` | dependency | dependency (no direct import; used via rest-client result values) |
| `apps/toolbox/src/composables/useGatewayScanner.ts:1-2` | direct import (dead composable) | |
| `packages/store-api-client` | none | none |
| `packages/cli`, `packages/bundler`, `packages/validator`, `packages/vscode-extension`, `apps/store` | none | none |
| `ddf-tools-action` | none | none |

Toolbox code that calls ts-results-es methods on rest-client results:
`machines/gateway.ts` (`:250`, `:288`, `:294`, `:342`, `:408-442`, `:535`),
`machines/discovery.ts:67`, `:88`, `form-gateway-credentials.vue:45-50`, `:67`, `:92`,
`btn-gateway-edit-name.vue:30-36`, `chip-ddf-policy.vue:90`,
`settings/devices/ddf.vue:85-86`, `tools/rest-client.vue:305-319`.

## What would break with an API change

### `rest-client`

Blast radius is limited to `apps/toolbox` (no npm users, no other workspace user).

- **Dropping ts-results-es / changing the `Result[]` return shape** breaks every
  call site listed above (~10 files) plus `FindGatewayResult` guards in the
  gateway machine. This is the largest single change.
- **Replacing axios** is internal to `gateway/index.ts` (one `axios.request` call)
  and does not touch the toolbox, except that the toolbox can then drop its own
  axios dependency once `useGatewayScanner.ts` is removed.
- **Renaming/removing endpoint aliases or reshaping response schemas** breaks
  the 14 aliases above and the derived types (`ExtractResponseSchemaForAlias<...>`).
  The other 39 aliases are only reachable through the generic REST explorer.
- **Changing `EndpointDefinition` / `ParameterDefinition`** (`category`, `name`,
  `path`, `method`, `parameters`, `knownParam`, `format`, `description`,
  `sample`, `schema`) breaks `tools/rest-client.vue`, `input-rest-client-param.vue`
  and `getParamZodSchema` (`btn-gateway-edit-name.vue`).
- **Changing `addResponseWatcher` / `ResponseWatcherParam`** breaks the
  upload-refresh logic in `machines/gateway.ts:334-342`.
- **Changing `websocketSchema()`** breaks event parsing in
  `machines/gateway.ts:152-170`.
- Two imports (`DDFDescriptor`, `GatewayResponse`) are already broken today;
  they would be dropped in any refactor.

### `store-api-client`

- **`createStoreClient({ url, token, fetch })`** is used by all three consumers;
  renaming options breaks all three.
- **`uploadBundles(client, files, state)` and `StoreBundleUploadFileResult`**
  (`file`, `success`, `id`, `error.code`, `error.message`) are used by the CLI
  (two commands), the toolbox and the action. The action string-matches
  `error.code === "bundle_hash_already_exists"`, so renaming that code or the
  discriminant silently changes its behaviour (counted as failure instead of
  "already exists").
- **`generateDdfUuids(client, n)` returning `{ uuids, expire_at }`** is used by the
  CLI `bulk` command and the action `auto` UUID commit.
- **`StoreAccountClient` (16 methods), `searchBundles` query shape (snake_case
  string fields), `getBundle`, `getBundleVersions`, `downloadBundle`,
  `signBundle`, `deprecateBundle`** and their result types are toolbox-only.
- **Hard-coded routes outside the client:** CLI (`upload.ts`, `bundle.ts`) and
  toolbox (`lib/store-api.ts:99`) build `v1/bundles/:id/download` URLs by hand,
  and the action calls `GET /health` by hand. Moving these routes breaks them
  even if the client is updated.
- **Release mechanics:** monorepo consumers pick up changes immediately (source
  aliases). The action only changes when its `package.json` is bumped and its
  `dist/index.mjs` rebuilt; with `^0.1.0`, a `0.2.0` breaking release needs an
  explicit bump in `ddf-tools-action`, while a `0.1.x` patch with a breaking
  change would flow in on the next lockfile update.
