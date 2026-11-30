# deconz-rest-plugin REST endpoint inventory (Issue #151)

Research date: 2026-11-30

Source of truth: local clone of `deconz-rest-plugin` (fork `zehir/deconz-rest-plugin`),
commit `c12ae7144f097972c68d59ebf662d7d75690340a` (2026-11-08). Every `file:line`
below points into that commit. Client compared against
`packages/rest-client/src/gateway/endpoints.ts` on `origin/main` (`539c77ec`).

## Question

Which REST endpoints does the deconz-rest-plugin C++ code actually implement? For each:
method, path, params/body, response shape, error shapes. How does
`packages/rest-client/src/gateway/endpoints.ts` differ (missing, obsolete, wrong)? Can the
list be generated or checked automatically from the C++ code?

## Summary

- The plugin exposes **about 115 routes** under `/api`, plus `POST /api/fileupload`,
  `GET /description.xml`, the WebSocket upgrade and a generic `OPTIONS` (CORS) responder. All
  routing is hand-written `if/else` chains in one top-level broker
  (`de_web_plugin.cpp:15663`) plus one `handleXxxApi` function per resource.
- `endpoints.ts` covers **53 routes** (one of them, `discover`, is the Phoscon cloud and not
  the plugin). It covers most of lights/sensors/groups/config/devices/ddf/alarmsystems.
  It has **nothing** for scenes (`/groups/<id>/scenes/...`), rules, schedules,
  resourcelinks, touchlink, userparameter, capabilities, info/timezones, light/sensor
  `data` history, `lights/<id>/config`, light search, thermostat schedules, Wi-Fi and
  zigbee config, restart/shutdown, or the unauthenticated `GET /api/config`.
- The client has **no endpoint for a route the plugin doesn't have**. Nothing is obsolete
  at the route level. The bugs are in methods, bodies and response handling:
  1. `reloadDeviceDDF` uses **GET**. The plugin only accepts **PUT**
     (`rest_devices.cpp:82`), so the call always returns 404 `ERR_RESOURCE_NOT_AVAILABLE`.
  2. `resetPassword` (`DELETE /api/config/password`) parses the response as `json`, but the
     plugin's success response has an **empty body** (`rest_configuration.cpp:2747-2771`).
     The client ends up with `RESPONSE_PARSE_FAILED` on success.
  3. `uploadDDFBundle` uses response format `blank`, so the client **ignores the body and
     the HTTP status** (`packages/rest-client/src/gateway/index.ts:383`). Error 400
     `ERR_INVALID_DDF_BUNDLE` comes back as success, and the returned bundle hash
     `{"success":{"id":"<sha256>"}}` (`rest_ddf.cpp:668-675`) is lost.
  4. `updateSoftware` expects `strictObject({update})`, but on ARM builds the plugin adds
     `/config/swupdate2/state` (`rest_configuration.cpp:2366-2369`). Validation fails on
     exactly the platform where the update applies (Raspberry Pi).
  5. `updateAlarmSystemAddDevice` sends no body. The plugin only accepts that for IAS ACE
     keypads. Any other device needs `armmask` (and optionally `trigger`)
     (`rest_alarmsystems.cpp:624-654`).
  6. `updateAlarmSystemArmState` marks `code0` as optional. The plugin requires it
     (`rest_alarmsystems.cpp:475-480`).
  7. `deletelight` has no `reset` body parameter. The plugin accepts one
     (`rest_lights.cpp:3743`, like `deleteSensor`).
  8. `writableConfigSchema` is missing writable keys `rgbwdisplay`, `homebridgeupdate`,
     `networkopenduration`, `localtime` and `disablePermitJoinAutoOff`
     (`rest_configuration.cpp:1846-2274`).
- Two **plugin-side bugs** showed up along the way:
  - `GET /devices/<uid>/<item>/introspect` only resolves sensors. The light lookup result is
    thrown away (`rest_devices.cpp:1082`), so light sub-devices always get 404.
  - `GET /ddf/descriptors` may emit `"next"` twice when pagination crosses the user and
    system bundle directories (`rest_ddf.cpp:238-300`). This is plausible from reading the
    code; I did not run it.
- **Automation:** the routes **can** be extracted mechanically. Each dispatch function puts
  a `// METHOD /api/<apikey>/path` comment above each branch. A 30-line Python scan of those
  comments found 115 routes (prototype under "Can the list be generated?"). But the comments
  drift from the code in a few places, so a reliable checker must parse the `if` conditions.
  Body params are only partly extractable (`map.contains("x")`, `param == "x"`). Response
  shapes cannot be extracted statically; that needs runtime contract tests.

## Cross-cutting behaviour

### Routing and auth

- Entry point: `DeRestPlugin::handleHttpRequest` (`de_web_plugin.cpp:15663`). The path is
  split on `/` into `req.path`, and the query string is not part of it (`de_web_plugin.cpp:15711`).
  Handlers that need query params parse `req.hdr.url()` (for example
  `rest_lights.cpp:649-664`, `rest_ddf.cpp:193-213`).
- The API key is `path[1]` (`de_web_plugin.cpp:547-555`). `authorise()` sets
  `ApiAuthFull` when the key is in the whitelist, `ApiAuthLocal` for 127.0.0.1, and
  `ApiAuthInternal` for rule-engine requests that have no socket (`authorisation.cpp:129-199`).
- Dispatch order (`de_web_plugin.cpp:15833-15965`):
  1. `OPTIONS *`: CORS preflight, 200 with an empty body (`de_web_plugin.cpp:15725-15751`).
  2. `POST /api/fileupload`: multipart upload with no auth check. The file is saved as
     `deCONZ.tar.gz` (`de_web_plugin.cpp:15754-15812`). Returns 200 or 400, empty body.
  3. `GET /description.xml`: UPnP description (`de_web_plugin.cpp:15814-15831`).
  4. `/api/...` with a full or internal key: `GET /api/<key>` →
     `getFullState`, otherwise dispatch on `path[2]` (`de_web_plugin.cpp:15838-15924`).
     `gateways` is only compiled with `USE_GATEWAY_API`, which is OFF by default
     (`CMakeLists.txt:5`). `alarmsystems` is only routed if the subsystem exists.
  5. Without a valid key: `handleConfigBasicApi` (`de_web_plugin.cpp:15927`).
  6. Still unhandled and the caller is local, internal or full: `handleConfigLocalApi`
     (`de_web_plugin.cpp:15930-15933`).
  7. Fallback errors (`de_web_plugin.cpp:15935-15961`):
     - authorized + GET on a known module → 404 `ERR_RESOURCE_NOT_AVAILABLE (3)`
     - authorized, any other case → 404 `ERR_METHOD_NOT_AVAILABLE (4)`
     - not authorized → 403 `ERR_UNAUTHORIZED_USER (1)`

### Response and error shapes

- Success responses take one of three forms:
  - a JSON object (`rsp.map`)
  - a JSON array (`rsp.list`), usually Hue-style `[{"success": {"/path/key": value}}, ...]`
  - a raw string (`rsp.str`): `"{}"` / `"[]"` for empty collections, or pre-serialized JSON
  The content type is always `application/json`, except binaries (`de_web_plugin.cpp:15968-15984`).
- Errors are always an array of
  `{"error": {"type": <int>, "address": "<path>", "description": "<text>"}}`
  (`rest_api.cpp:38-50`). `address` and `description` are HTML-escaped.
- Error codes are defined in `rest_api.h:22-49`. The client map in
  `packages/rest-client/src/core/errors.ts:81-109` **matches exactly** (1-8, 11, 12, 100,
  101, 201, 202, 301, 302, 402, 501, 502, 601, 607, 608, 901, 950, 951).
- HTTP status values used: 200, 304 (ETag), 400, 401, 403, 404, 501, 503.
  **Non-normal API modes** (Hue, Echo, Strict) get every non-200 status rewritten to 200
  (`de_web_plugin.cpp:15988-15991`). The mode is picked from the key's `devicetype` (`hue_`,
  `Hue `, `Echo`, `iConnect`…) (`authorisation.cpp:172-189`), which is why the client has a
  TODO to blacklist those prefixes.
- **ETag / If-None-Match → 304** on `GET` for full state, config, basic config, lights,
  light, groups, group, sensors and sensor (for example `rest_lights.cpp:112-122`,
  `rest_configuration.cpp:1201-1210`).
- **Accept-header versioning**: `application/vnd.ddel.v1|v1.1|v2|v3` selects `ApiVersion_*`
  (`de_web_plugin.cpp:535-543`, `rest_api.h:74-80`). Several fields depend on it. For
  example, config fields `permitjoin`, `otaustate`, `groupdelay`… only appear for v1+
  (`rest_configuration.cpp:990`), and light/group fields vary
  (`rest_lights.cpp:372-614`, `rest_groups.cpp:1900`). The client always sends
  `application/vnd.ddel.v1.1` (`packages/rest-client/src/gateway/index.ts:73`).
- Most `PUT` routes also accept `PATCH` (see the tables).
- Unknown keys in `PUT /config` are silently ignored (no `ERR_PARAMETER_NOT_AVAILABLE`).
  For lights, sensors and groups, unknown keys usually produce error 6.

## Inventory by resource

Legend: `<key>` = API key, `C` = covered by `endpoints.ts` (alias in brackets), `—` = missing.

### Authentication and basic config (`rest_configuration.cpp`)

| Method | Path | Dispatch | Handler | Client |
|---|---|---|---|---|
| POST | `/api` | `:657` | `createUser` `:829` | C (`createAPIKey`) |
| GET | `/api/challenge` | `:662` | `getChallenge` `:1624` | C (`createChallenge`) |
| GET | `/api/config` and `/api/<invalid>/config` | `:667`, `:677` | `getBasicConfig` `:1383` | — |
| DELETE | `/api/config/password` | `:672` | `deletePassword` `:2747` | C (`resetPassword`), **wrong response format** |

- **POST /api**
  - Body: `devicetype` (required, `:863`), `username` (optional, string of at least 10 chars, `:872-878`).
    `hmac-sha256` or HTTP Basic auth is checked by `allowedToCreateApikey` when the gateway
    is locked (`:850`). Localhost bypasses the lock when `gwAllowLocal` is set (`:846`).
  - Response: `[{"success":{"username":"<key>"}}]` (`:930-933`).
  - Errors: 2 invalid JSON (400), 5 missing `devicetype` (400), 7 invalid username (400),
    101 link button not pressed (from `allowedToCreateApikey`).
- **GET /api/challenge**
  - Response: `{"challenge":"<sha256 hex>"}`.
  - Errors: 503 + error 3 if called more than once every 5 s (`:1629-1633`).
- **GET /api/config** (no key)
  - Response: `basicConfigToMap` (`:1163-1188`): `name`, `modelid`, `swversion`,
    `apiversion`, `datastoreversion`, `mac`, `bridgeid`, `factorynew`, `replacesbridgeid`,
    `starterkitid`, `devicename`, plus `gateways` in some cases (`:1435`). Supports ETag.
- **DELETE /api/config/password**
  - Only works within 10 minutes of uptime. Otherwise 403 + error 1 (`:2753-2762`).
  - Success: 200 with an **empty body** (`:2770`).

### Config, full API key required (`rest_configuration.cpp:724-819`)

| Method | Path | Handler | Client |
|---|---|---|---|
| GET | `/api/<key>` | `getFullState` `:1196` | C (`getFullState`) |
| GET | `/api/<key>/config` | `getConfig` `:1356` | C (`getConfig`) |
| PUT, PATCH | `/api/<key>/config` | `modifyConfig` `:1651` | C (`updateConfig`), schema incomplete |
| DELETE | `/api/<key>/config/whitelist/<key2>` | `deleteUser` `:2316` | C (`deleteAPIKey`) |
| POST | `/api/<key>/config/update` | `updateSoftware` `:2353` | C, **strict schema breaks on ARM** |
| POST | `/api/<key>/config/updatefirmware` | `updateFirmware` `:2461` | C (`updateFrimware`, typo) |
| POST | `/api/<key>/config/export` | `exportConfig` `:2485` | C |
| POST | `/api/<key>/config/import` | `importConfig` `:2527` | C |
| POST | `/api/<key>/config/reset` | `resetConfig` `:2582` | C (`resetGateway`) |
| PUT | `/api/<key>/config/password` | `changePassword` `:2664` | C |
| POST | `/api/<key>/config/restart` | `restartGateway` `:2380` | — |
| POST | `/api/<key>/config/restartapp` | `restartApp` `:2409` | — |
| POST | `/api/<key>/config/shutdown` | `shutDownGateway` `:2432` | — |
| POST | `/api/<key>/config/wifiscan` | `scanWifiNetworks` `:3741` | — |
| GET | `/api/<key>/config/wifi` | `getWifiState` `:2835` | — |
| PUT | `/api/<key>/config/wifi` | `configureWifi` `:2869` | — |
| PUT | `/api/<key>/config/wifi/restore` | `restoreWifiConfig` `:3024` | — |
| GET | `/api/<key>/config/zigbee` | `getZigbeeConfig` `:1450` | — |
| PUT | `/api/<key>/config/zigbee/<id>` | `putZigbeeConfig` `:1468` | — |
| PUT | `/api/<key>/config/homebridge/reset` | `resetHomebridge` `:3755` | — |

Localhost only (`handleConfigLocalApi`, `rest_configuration.cpp:692-718`; used by system
scripts, not a client concern): `GET /api/<k>/config/wifi`,
`PUT /api/<k>/config/wifi/updated`, `PUT /api/<k>/config/wifi/scanresult`,
`PUT /api/<k>/config/homebridge/updated`.

Details:

- **getFullState** response: object with `config`, `lights`, `groups`, `schedules`, `scenes`,
  `sensors`, `rules`, `resourcelinks` and `alarmsystems` (`:1335-1346`). This matches the
  client schema keys.
- **modifyConfig** body keys and their success paths `/config/<key>`:
  - `name`: string, at most 16 chars (`:1674-1679`)
  - `rfconnected`: bool (`:1708`); error 901 / 201 when busy or off
  - `updatechannel`: `stable|alpha|beta` (`:1754`)
  - `permitjoin`: 0-255 (`:1783`)
  - `groupdelay`: 0-5000 ms (`:1822`)
  - `rgbwdisplay` (`:1846`)
  - `otauactive` (`:1870`)
  - `homebridgeupdate` (`:1896`)
  - `discovery` (`:1919`)
  - `unlock`: 0-600 s (`:1954`, `de_web_plugin_private.h:61`)
  - `zigbeechannel`: 11/15/20/25 (`:1986`)
  - `networkopenduration` (`:2014`)
  - `timezone` (`:2040`)
  - `utc` / `UTC`: `yyyy-MM-ddTHH:mm:ss` (`:2091-2155`)
  - `localtime` (`:2161`)
  - `timeformat`: `12h|24h` (`:2218`)
  - `websocketnotifyall` (`:2245`)
  - `disablePermitJoinAutoOff` (`:2262`)
  - `lightlastseeninterval` (`:2278`)

  Errors: 2 empty or invalid body (400), 7 per invalid value (400), 901 / 951 / 201 for
  `rfconnected`. The client's `writableConfigSchema` (`schemas/configSchema.ts:265-291`)
  lacks `rgbwdisplay`, `homebridgeupdate`, `networkopenduration`, `localtime` and
  `disablePermitJoinAutoOff`.
- **deleteUser** success: `[{"success":"/config/whitelist/<key2> deleted."}]` (a string, not
  an object) (`:2333-2335`). If the key is unknown: 200 with body `[]` (`:2344`), not an error.
  The client then returns an empty result list instead of its `delete_api_key_failed` error,
  because the schema only runs when `success` exists.
- **updateSoftware**: `[{"success":{"/config/update":…, "/config/swupdate2/state":…}}]`. The
  second key only exists under `#ifdef ARCH_ARM` (`:2366-2369`). The client's `strictObject({update})`
  rejects it.
- **resetConfig** body: `resetGW` and `deleteDB`, both bool and both required (error 5 if
  missing, `:2596-2612`). Success `/config/reset: "success"` (`:2637`).
- **changePassword** body: `username`, `oldhash`, `newhash` (base64 of `user:pass`). Returns
  401 + error 7 when the old hash is wrong (`:2712-2713`), success `/config/password: "changed"`
  (`:2728`).
- **export / import / updatefirmware**: success `/config/<op>`. Export and import return 503
  when the backup or restore fails (`:2485-2576`).

### Lights (`rest_lights.cpp:37-101`)

| Method | Path | Handler | Client |
|---|---|---|---|
| GET | `/lights` | `getAllLights` `:107` | C (`getlights`) |
| POST | `/lights` | `searchNewLights` `:156` | — |
| GET | `/lights/new` | `getNewLights` `:185` | — |
| GET | `/lights/<id>` | `getLightState` `:689` | C (`getlight`) |
| GET | `/lights/<id>/data?maxrecords=&fromtime=` | `getLightData` `:629` | — |
| PUT, PATCH | `/lights/<id>/state` | `setLightState` `:748` | C (`updatelightState`) |
| PUT, PATCH | `/lights/<id>/config` | `setLightConfig` `:1789` | — |
| PUT, PATCH | `/lights/<id>` | `setLightAttributes` `:3516` | C (`updateLightAttr`), only `name` |
| DELETE | `/lights/<id>` | `deleteLight` `:3743` | C (`deletelight`), no `reset` body |
| DELETE | `/lights/<id>/scenes` | `removeAllScenes` `:3854` | — |
| DELETE | `/lights/<id>/groups` | `removeAllGroups` `:3903` | — |

- **GET /lights**: object keyed by id, or `{}`. Supports ETag (`:107-150`).
- **POST /lights**: `[{"success":{"/lights":"Searching for new devices","/lights/duration":N}}]`.
  Returns 503 + error 950 when the gateway is not connected (`:158-172`).
- **GET /lights/new**: result map plus `lastscan` (`active` / date / `none`) (`:185-211`).
- **setLightState** keys (`:840-1789`):
  - `on`, `bri`, `bri_inc`, `hue`, `sat`, `xy`, `ct`, `ct_inc`
  - `colormode`, `alert`, `effect`, `colorloopspeed`, `transitiontime`, `ontime`
  - `wrap`, `speed`, `gradient`, `music_sync`

  Some device types are routed to dedicated handlers with their own keys (`:803-839`):
  window covering (`setWindowCoveringState` `:2469`), Tuya (`:3029`), warning device
  (`:3203`), door lock (`:3388`), Xmas strip.

  Errors: 3 (404) unknown light, 201 device not reachable (sent with **200**, `:776-778`),
  2 invalid JSON, 7 invalid value, 6 unknown param.
- **setLightConfig** writes `config/*` items: `bri/*` (`couple_ct`, `execute_if_off`, `max`,
  `min`, `on_level`, `onoff_transitiontime`, `startup`), `color/ct/startup`,
  `color/execute_if_off`, `color/gradient/*`, `color/xy/startup*`, `locked`, `on/startup`,
  `reversed`, `speed`. Errors: 3, 6, 7, 8, 202.
- **setLightAttributes** keys: `name`, `powerup`, `calibration`, `reverse` (`:3516-3737`).
- **deleteLight** body: optional `{"reset": bool}`. Response `[{"success":{"id":"<id>"}}]`
  (`:3804`).

### Sensors (`rest_sensors.cpp:76-146`)

| Method | Path | Handler | Client |
|---|---|---|---|
| GET | `/sensors` | `getAllSensors` `:152` | C (`getSensors`) |
| GET | `/sensors/new` | `getNewSensors` `:2621` | C (`getSensorFindResult`) |
| GET | `/sensors/<id>` | `getSensor` `:207` | C (`getSensor`) |
| GET | `/sensors/<id>/data?maxrecords=&fromtime=` | `getSensorData` `:251` | — |
| POST | `/sensors` with empty body | `searchNewSensors` `:2592` | C (`addSensor`) |
| POST | `/sensors` with body | `createSensor` `:311` | C (`createCLIPSensor`, via the `?_query=create` trick) |
| PUT, PATCH | `/sensors/<id>` | `updateSensor` `:541` | C (`updateSensorattr`) |
| DELETE | `/sensors/<id>` | `deleteSensor` `:2508` | C (`deleteSensor`) |
| PUT, PATCH | `/sensors/<id>/config` | `changeSensorConfig` `:686` | C (`updateSensorConfig`, loose) |
| PUT, PATCH | `/sensors/<id>/state` | `changeSensorState` `:2290` | C (`updateSensorState`, loose) |
| POST, DELETE | `/sensors/<id>/config/schedule/Wbbb` | `changeThermostatSchedule` `:2165` | — |

- POST `/sensors` picks search or create based on whether the parsed body is empty
  (`:104-118`). The client's `?_query=create` suffix is harmless because the query string is
  not part of `req.path`.
- **createSensor** (CLIP only):
  - Body: `name`, `modelid`, `swversion`, `type` (a CLIP type), `uniqueid`,
    `manufacturername`, `state`, `config`.
  - Errors: 2, 502 list full, 5, 6, 501 type not allowed, 100 duplicate, 7 (`:311-535`).
- **updateSensor** keys: `name`, `mode`. `config` is rejected with error 8 (`:541-680`).
- **changeSensorConfig**: any `config/<x>` known to `getResourceItemDescriptor` and present
  on the sensor (`:750-775`).
  - Read-only keys return error 8: `pending`, `sensitivitymax`, `hostflags`,
    `lastchange*`, `enrolled`, plus `battery` / `reachable` for non-CLIP sensors.
  - A hard-coded list of about 75 `RConfig*` suffixes is handled specially (`:686-2160`).
  - DDF `writeParameters` (`state.timeout`, `change.timeout`) are honoured (`:788-812`).
- **deleteSensor** body: optional `{"reset": bool}`. Response
  `{"success":{"id":…}}` plus `"/sensors/<id>/reset"` (`:2549-2569`).
- **searchNewSensors**: `/sensors` and `/sensors/duration` keys. Returns 503 + error 950 when
  not connected (`:2596-2607`).

### Groups and scenes (`rest_groups.cpp:25-104`)

| Method | Path | Handler | Client |
|---|---|---|---|
| GET | `/groups` | `getAllGroups` `:110` | C |
| POST | `/groups` | `createGroup` `:161` | C |
| GET | `/groups/<id>` | `getGroupAttributes` `:372` | C |
| PUT, PATCH | `/groups/<id>` | `setGroupAttributes` `:407` | C (`updateGroupAttr`) |
| PUT, PATCH | `/groups/<id>/action` | `setGroupState` `:732` | C (`updateGroupState`) |
| DELETE | `/groups/<id>` | `deleteGroup` `:1756` | C |
| POST | `/groups/<gid>/scenes` | `createScene` `:1994` | — |
| GET | `/groups/<gid>/scenes` | `getAllScenes` `:2250` | — |
| GET | `/groups/<gid>/scenes/<sid>` | `getSceneAttributes` `:2300` | — |
| PUT, PATCH | `/groups/<gid>/scenes/<sid>` | `setSceneAttributes` `:2383` | — |
| PUT | `/groups/<gid>/scenes/<sid>/store` | `storeScene` `:2474` | — |
| PUT | `/groups/<gid>/scenes/<sid>/recall` | `recallScene` `:2914` | — |
| PUT, PATCH | `/groups/<gid>/scenes/<sid>/lights/<lid>/state` | `modifyScene` `:3052` | — |
| DELETE | `/groups/<gid>/scenes/<sid>` | `deleteScene` `:3336` | — |

- **createGroup** body: `name` (required), `type`, `class`, `uniqueid`. Errors: 2, 7, 301
  table full, 5. Response `{"success":{"id":"<id>"}}`.
- **setGroupAttributes** keys: `name`, `lights`, `hidden`, `class`, `lightsequence`,
  `multideviceids`. Errors: 2, 3, 7, 302.
- **setGroupState** keys: `on`, `toggle`, `bri`, `bri_inc`, `hue`, `sat`, `ct`, `ct_inc`,
  `xy`, `alert`, `effect`, `colorloopspeed`, `transitiontime`, `ontime`, `onoffcontrol`,
  `wrap`, `open`. Errors: 950 (503), 3, 2, 7, 8, 901 / 951 busy.
- **Scenes**:
  - `createScene` body: `name`, `id`. Errors: 950, 2, 3, 100, 7, 402, 951.
  - `storeScene` body: `transitiontime`.
  - `modifyScene` body: `on`, `bri`, `xy`, `ct`, `transitiontime`.
- **`/api/<key>/scenes` is a stub**: any method and any sub-path returns 200 `{}`
  (`rest_scenes.cpp:20-30`).

### Devices (`rest_devices.cpp:69-118`, documented in code as "Unstable API")

| Method | Path | Handler | Client |
|---|---|---|---|
| GET | `/devices` | `getAllDevices` `:251` | C |
| GET | `/devices/<uid>` | `getDevice` `:276` | C |
| PUT | `/devices/<uid>/ddf/reload` | `putDeviceReloadDDF` `:1202` | C (`reloadDeviceDDF`), **wrong method: GET** |
| PUT | `/devices/<uid>/ddf/policy` | `putDeviceSetDDFPolicy` `:1240` | C |
| GET | `/devices/<uid>/ddf` | `getDeviceDDF` `:775` | C |
| GET | `/devices/<uid>/ddffull` | `getDeviceDDF` `:775` | C |
| GET | `/devices/<uid>/introspect` | `RIS_GetDeviceIntrospect` `:823` | — (stub: `{"introspect": false}`) |
| GET | `/devices/<uid>/[<prefix>/]<item>/introspect` | `RIS_GetDeviceItemIntrospect` `:1092` | C (`getDeviceItemIntrospect`) |
| PUT | `/devices/<uid>/installcode` | `putDeviceInstallCode` `:1130` | C (`pairDevice`) |

- **GET /devices**: JSON array of uniqueid strings, or `[]` (`:251-268`).
- **GET /devices/<uid>**:
  - Fields: `productid`, `ddf_policy`, `ddf_hash` (bundle only), `uniqueid`, top-level
    `lastseen`, `lastannounced`, `manufacturername`, `modelid`, `swversion` and `name`, plus
    `subdevices[]`. Each sub-device holds its `attr/*` values, then for every other
    `<prefix>/<item>` a `{value, lastupdated}` pair (`:276-385`).
  - Unknown device: 404 with an **empty body** (no error object, `:284-289`).
- **ddf / ddffull**: pre-serialized DDF JSON (`ddfSerializeV1`). Returns 404 `{}` when no
  valid DDF exists (`:775-815`).
- **ddf/reload**: `[{"success":{"reload":"<uid>"}}]`. An invalid uid returns 200 with an
  empty body (a `// TODO`, `:1202-1232`).
- **ddf/policy**:
  - Body: `policy` ∈ `latest_prefer_stable|latest|pin|raw_json`, plus `hash` (required for
    `pin`).
  - Response: success entries `/devices/<uid>/ddf/policy` and `/devices/<uid>/ddf/hash`.
  - Errors: 404 + error 3, 400 + error 2 / 5 / 7 (`:1240-1401`).
- **installcode** body: `installcode`. Response `{"success":{"installcode","mmohash"}}`.
  Errors: 2, 5, 7, 901 (503) (`:1130-1200`).
- **item introspect**: button-event map for `state/buttonevent`, otherwise a generic
  descriptor. 404 with an empty body when the item is unknown. **Bug**: lights are never found
  (`rest_devices.cpp:1076-1086`, the `getResource(RLights,…)` result is not assigned).

### DDF bundles (`rest_ddf.cpp:683-704`)

| Method | Path | Handler | Client |
|---|---|---|---|
| GET | `/ddf/descriptors[?next=<n>]` | `REST_DDF_GetDescriptors` `:181` | C |
| GET | `/ddf/bundles/<sha256>` | `REST_DDF_GetBundle` `:316` | C (two aliases: blob and decoded) |
| POST | `/ddf/bundles` (multipart) | `REST_DDF_PostBundles` `:443` | C (`uploadDDFBundle`), **response ignored** |

- **descriptors**:
  - Pages of 64 entries from the user and system bundle directories.
  - Response: object keyed by bundle hash, each value being the `DESC` chunk JSON plus
    `file_hash`, and a numeric `next` cursor when more remain (`:69-174`, `:238-300`).
  - A bad `next` value returns 400 with an empty body (`:203-212`).
- **bundle download**: `application/octet-stream` with `Content-Disposition` (`:413-419`, header written at `de_web_plugin.cpp:16010`).
  Returns 404 + error 3 when the bundle is missing (`:433-437`). The client's `blob` format
  would wrap that 404 JSON body as a Blob.
- **upload**:
  - Requires `multipart/form-data` with a boundary. Content-Length must be 32-512000, else
    the route is unhandled and falls back to 404 error 4 (`:455-458`).
  - Response: `[{"success":{"id":"<bundle sha256>"}}]` (`:668-675`).
  - Errors: 400 + error 12 invalid bundle, 503 + error 901.

### Alarm systems (`rest_alarmsystems.cpp:182-252`)

| Method | Path | Handler | Client |
|---|---|---|---|
| GET | `/alarmsystems` | `getAllAlarmSystems` `:254` | C |
| POST | `/alarmsystems` | returns **501 Not Implemented** with an empty body (`:192-196`) | commented out (correct) |
| GET | `/alarmsystems/<id>` | `getAlarmSystem` `:269` | — |
| PUT | `/alarmsystems/<id>` | `putAlarmSystemAttributes` `:392` | C |
| PUT | `/alarmsystems/<id>/config` | `putAlarmSystemConfig` `:302` | C |
| PUT | `/alarmsystems/<id>/device/<uid>` | `putAlarmSystemDevice` `:574` | C, **missing body** |
| DELETE | `/alarmsystems/<id>/device/<uid>` | `deleteAlarmSystemDevice` `:702` | C |
| PUT | `/alarmsystems/<id>/{disarm,arm_stay,arm_night,arm_away}` | `putAlarmSystemArmMode` `:449` | C, `code0` should be required |

- Success entries look like `/alarmsystems/<id>/<suffix>` (`addSuccessEntry`, `:290-298`).
- **attributes**: only `name`, 1-32 chars (`:423-438`). Other keys get error 6.
- **config**:
  - `code0` sets `configured` (`:332-349`).
  - All other `config/*` keys are allowed except read-only `armmode` and `configured`
    (`:366-378`).
- **device**:
  - Body: `armmask` (a combination of `A`, `S`, `N`) and optional `trigger` (a resource item
    path).
  - `armmask` is mandatory for anything that is not an IAS ACE keypad (`:624-654`).
  - Response `{"success":{"added":"/alarmsystems/<id>/device/<uid>"}}` (`:685-687`).
  - Errors use status **404** even for invalid values (`:640-652`).
- **arm mode**:
  - `code0` is required (error 5 with 400, `:475-480`). A wrong code gives 400.
  - Success `/alarmsystems/<id>/config/armmode`. Returns 503 if the change fails (`:507-512`).

### Endpoints entirely absent from the client

| Resource | Routes (dispatch line) | Notes |
|---|---|---|
| Schedules | GET/POST `/schedules`, GET/PUT/PATCH/DELETE `/schedules/<id>` (`rest_schedules.cpp:43-66`) | Body: `name`, `description`, `command{address,method,body}`, `time`/`localtime` (with `A`, `PT`, `T` forms), `status`, `autodelete`, `activation` (`:233-698`) |
| Rules | GET/POST `/rules`, GET/PUT/PATCH/DELETE `/rules/<id>` (`rest_rules.cpp:34-57`) | Body: `name`, `conditions[]`, `actions[]`, `periodic`, `status`. Errors 601, 5, 11, 7, 607/608 (`:340-819`) |
| Resourcelinks | GET/POST `/resourcelinks`, GET/PUT/PATCH/DELETE `/resourcelinks/<id>` (`rest_resourcelinks.cpp:31-54`) | Body: `name`, `description`, `classid`, `links`, `recycle` |
| Touchlink | POST/GET `/touchlink/scan`, POST `/touchlink/<id>/identify`, POST `/touchlink/<id>/reset` (`rest_touchlink.cpp:86-104`) | Scan result has `scanstate`, `lastscan`, `result` (`:153-188`) |
| User parameters | POST `/userparameter`, POST/PUT/PATCH/GET/DELETE `/userparameter/<p>`, GET `/userparameter` (`rest_userparameter.cpp:35-63`) | Free-form key/value store; error 100 on duplicate add |
| Capabilities | GET `/capabilities` (`rest_capabilities.cpp:22`) | Limits for lights, sensors, groups, scenes, rules, schedules, resourcelinks, streaming, plus `timezones` |
| Info | GET `/info/timezones` (`rest_info.cpp:22`) | Array of tz names |
| Gateways | GET `/gateways`, GET `/gateways/<id>`, PUT `/gateways/<id>/state`, POST/DELETE `/gateways/<id>/cascadegroup` (`rest_gateways.cpp:36-59`) | Only with `USE_GATEWAY_API` (OFF by default, legacy) |

## Gap analysis: `endpoints.ts`

### Missing (implemented by the plugin, absent from the client)

Highest value first, judged by what the toolbox likely needs:

1. Scenes under groups (8 routes)
2. `PUT /lights/<id>/config`
3. `GET /alarmsystems/<id>`
4. `POST /lights` and `GET /lights/new` (light search)
5. `GET /api/config` (unauthenticated: name, bridgeid, apiversion; useful before pairing)
6. `GET /capabilities` and `GET /info/timezones`
7. `GET /lights|sensors/<id>/data`
8. `DELETE /lights/<id>/scenes|groups`
9. Thermostat schedule (`/sensors/<id>/config/schedule/Wbbb`)
10. `POST /config/restart|restartapp|shutdown|wifiscan`, Wi-Fi and zigbee config
11. Rules, schedules, resourcelinks, touchlink and userparameter (full CRUD families)
12. `GET /devices/<uid>/introspect` (stub, low value)

### Obsolete

None at the route level. Every client path is routed by the plugin. `createAlarmSystem` is
already commented out and is still 501 in the plugin (`rest_alarmsystems.cpp:192-196`), which
is consistent.

### Wrong

| Alias | Problem | Evidence |
|---|---|---|
| `reloadDeviceDDF` | method `get`, plugin needs `PUT` → always 404 | `rest_devices.cpp:81-85` |
| `resetPassword` | format `json` on an empty 200 body → `RESPONSE_PARSE_FAILED` | `rest_configuration.cpp:2768-2771`; `gateway/index.ts:235-242` |
| `uploadDDFBundle` | format `blank` drops the status and body: errors look like success, returned hash lost | `rest_ddf.cpp:448-449,668-675`; `gateway/index.ts:383-390` |
| `updateSoftware` | `strictObject({update})` but ARM adds `swupdate2/state` | `rest_configuration.cpp:2366-2369` |
| `updateAlarmSystemAddDevice` | no body; `armmask` mandatory for non-keypad devices | `rest_alarmsystems.cpp:624-654` |
| `updateAlarmSystemArmState` | `code0` optional in client, required by plugin | `rest_alarmsystems.cpp:475-480` |
| `updateConfig` | `writableConfigSchema` misses 5 writable keys | `rest_configuration.cpp:1846,1896,2014,2161,2262` |
| `deletelight` | missing optional `reset` body | `rest_lights.cpp:3743-3800` |
| `updateLightAttr` | only `name`; plugin also takes `powerup`, `calibration`, `reverse` | `rest_lights.cpp:3516-3737` |
| `deleteAPIKey` | unknown key returns 200 `[]`, which yields an empty result instead of the intended `Err` | `rest_configuration.cpp:2344` |
| `getDevice` / `getDeviceItemIntrospect` | 404 has an empty body. Status ≠ 200 forces format to `jsonArray` (`gateway/index.ts:235`) → `JSON.parse("")` throws → `httpError(404)`, which is acceptable but not a deCONZ error | `rest_devices.cpp:284-289,1097-1101` |
| cosmetic | `getDevice` description says "Returns the group…"; `updateFrimware` typo; `createGroup` description copied from `getGroup` | `endpoints.ts:799-803,489,990` |

The `setDeviceDDFPolicy` prefix regex is built with `${deviceUUIDRegex}`, which stringifies
with its surrounding `/`. The result accidentally matches `/devices/<uid>/ddf/`, so it works,
but it is fragile.

## Can the list be generated or checked automatically?

**Routes: yes, with caveats.**

- Every resource has exactly one dispatch function, all named predictably:
  - `DeRestPluginPrivate::handle<Resource>Api`
  - `RestDevices::handleApi`
  - `REST_DDF_HandleApi`
  - `AS_handleAlarmSystemsApi`
- They are wired in one place (`de_web_plugin.cpp:15838-15924`).
- Each branch is preceded by a `// METHOD[, METHOD] /api/<apikey>/path` comment. Scanning those
  comments inside the dispatch functions (prototype below) returned 115 routes that match the
  manual inventory.
- The comments are not authoritative. Drift found:
  - `PUT` in the comment where the code accepts `PUT|PATCH` (`rest_groups.cpp:77-78`,
    `rest_userparameter.cpp:45-46`)
  - `/api/config/zigbee` comments that omit `<apikey>` (`rest_configuration.cpp:746,751`)
  - a typo, `<uniuqueid>` (`rest_devices.cpp:101`)
  - routes in the broker that sit outside any dispatch function (`/api/fileupload`,
    `description.xml`, `de_web_plugin.cpp:15754,15814`)
- Two condition styles coexist: `req.path.size() == N && req.hdr.method() == "X" && req.path[i] == "seg"`
  and `req.hdr.pathComponentsCount() == N && req.hdr.httpMethod() == HttpX && req.hdr.pathAt(i) == "seg"`.
  Both are regular enough to parse with regexes or tree-sitter-cpp, which would be more
  robust than comments.

**Params: partially.**

- Hand-written handlers check keys with `map.contains("x")`; light state uses `param == "x"`.
  Both can be grepped per handler.
- Sensor and light config go through `getResourceItemDescriptor("config/<x>")` plus long
  `rid.suffix == RConfigXxx` chains. Mapping those back to strings needs the `RConfig*` constant
  table (`resource.cpp`).
- Types and ranges are buried in imperative checks and cannot realistically be extracted.

**Responses and errors: no, not statically.**

- Error codes per handler can be listed (`errorToMap(ERR_…)` sites), and so can HTTP statuses
  (`rsp.httpStatus = …`).
- Shapes are built imperatively (`rsp.map[...]`, `rspItemState["/path"]`, raw strings, `cj`
  serializers), so they need runtime checks.

**Suggested approach** (input for #155 / #157):

1. A script, Python or Node, that walks `rest_*.cpp`. It finds the dispatch functions, parses
   each branch condition into `(methods, segments with literals and placeholders)`, and emits
   JSON. Pin it to a plugin commit.
2. A test in `packages/rest-client` that compares that JSON with `endpoints` (method + path
   template). It should fail on any client route the plugin lacks, and report plugin routes
   the client lacks as an allow-listed TODO.
3. For response shapes, run contract tests against a real or containerized gateway, or use
   recorded fixtures validated by the zod schemas.

Prototype used for this research (comment-based; finds 115 routes):

```python
import re, glob, os
DISPATCH = re.compile(r'^int\s+(?:\w+::)?(handle\w*Api|REST_DDF_HandleApi|AS_handleAlarmSystemsApi|handleApi)\s*\(')
ROUTE = re.compile(r'//\s*((?:GET|PUT|POST|DELETE|PATCH)(?:\s*,\s*(?:GET|PUT|POST|DELETE|PATCH))*)\s+(\S+)')
for f in sorted(glob.glob(ROOT + '/rest_*.cpp')):
    inside = None
    for i, l in enumerate(open(f).read().split('\n')):
        if DISPATCH.match(l): inside = True; continue
        if inside and l.startswith('}'): inside = None; continue
        if inside and (r := ROUTE.search(l)):
            print(f'{os.path.basename(f)}:{i+1}\t{r.group(1)}\t{r.group(2)}')
```

## Out of scope / not verified

- The WebSocket event API (`websocket_server.cpp`) and `description.xml` contents.
- The exact JSON produced by `lightToMap`, `sensorToMap`, `groupToMap` and `configToMap`,
  compared field by field with the zod schemas in `schemas/*.ts`. This is a separate,
  large comparison that depends on the Accept version and the DDF.
- Nothing was run against a live gateway; all behaviour comes from reading the code.
