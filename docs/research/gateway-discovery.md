# Gateway discovery and API key acquisition (Issue #152)

Research date: 2026-11-30

## Question

What does the Phoscon discovery service (`https://phoscon.de/discover`) return
(format, fields, reliability, limits, privacy)? Which other local discovery
methods do deCONZ gateways support (mDNS, UPnP/SSDP `description.xml`,
scanning)? What does this repo do today? How can a CLI obtain an API key
(link button / unlock, `POST /api`, alternatives)?

Sources:

- **Plugin**: `deconz-rest-plugin` source, commit `c12ae714` (2026-11-08),
  read locally. Paths below are relative to that repo.
- **Docs**: official deCONZ REST docs,
  <https://dresden-elektronik.github.io/deconz-rest-doc/> (pages
  *Getting started*, *Misc → Discovery*, *Misc → Authorization*,
  *Endpoints → Configuration*), fetched 2026-11-30.
- **Live**: a plain unauthenticated `GET https://phoscon.de/discover` on
  2026-11-30.
- **Repo**: this repo at `origin/main` (`539c77ec`).

## Summary

- `phoscon.de/discover` is a **cloud rendezvous service**. Each gateway sends
  its LAN address to it every 45 minutes by default. A client doing `GET`
  gets back the gateways that announced from **the same public IP**. The
  answer is a JSON array of `{id, internalipaddress, internalport,
  macaddress, name}`. It needs Internet access on both sides, and the
  entries can be stale or missing (CGNAT, VPN, discovery turned off). **On
  2026-11-30 the endpoint answered `502 Bad Gateway`.** Use it only as a
  best-effort hint, never as the only method.
- The local method that really works is **SSDP/UPnP**. The gateway answers
  `M-SEARCH` on `239.255.255.250:1900` and multicasts `NOTIFY` every 20 s,
  with a `LOCATION: http://<ip>:<port>/description.xml` header and a
  `GWID.phoscon.de: <bridgeid>` header. The plugin has **no mDNS/Zeroconf**
  support. A fallback is to probe known URLs or scan a subnet with
  `GET /api/config`, which needs no key.
- An **API key** comes from `POST /api` with `{"devicetype": "..."}`. The
  call succeeds only in one of these cases:
  1. the gateway is unlocked, either by "Authenticate app" in Phoscon or by
     `PUT /api/<key>/config {"unlock": n}` with n ≤ 600 s;
  2. the request carries HTTP Basic auth `delight:<gateway password>`;
  3. the request carries an `hmac-sha256` answer to `GET /api/challenge`,
     keyed with the adapter's install code;
  4. the request comes from localhost (`127.0.0.1`/`localhost`), which is
     allowed by default.

  For a CLI, the simplest flow is: ask for the password (Basic). If there is
  no password, show "unlock in Phoscon, then press Enter" and retry while
  the server returns error 101.

## 1. Phoscon Internet discovery

### How it works (gateway side)

- Default URL `https://phoscon.de/discover` and default interval
  `ANNOUNCE_INTERVAL` = 45 min (`de_web_plugin.cpp:703-704`,
  `de_web_plugin_private.h:369`). The interval must be in 0–180 min, and 0
  turns discovery off (`discovery.cpp:142-163`). The server can change the
  interval through an `interval` field in its reply
  (`discovery.cpp:433-440`).
- The first announce goes out 5 s after start-up, then one per interval
  (`discovery.cpp:64-68`). The announce is an **HTTP `PUT`** with a JSON
  body (`discovery.cpp:168-219`):

  | Field | Content |
  |---|---|
  | `name` | gateway name |
  | `mac` | **bridge ID** (`gwBridgeId`, e.g. `00212EFFFF00C5FB`), not the NIC MAC |
  | `internal_ip`, `internal_port` | LAN IP and HTTP port |
  | `https_port` | when set |
  | `interval` | announce interval (min) |
  | `swversion`, `fwversion` | deCONZ and adapter firmware versions |
  | `nodecount` | number of Zigbee nodes |
  | `uptime` | process uptime |
  | `updatechannel`, `runmode` | update channel, run mode |
  | `os` | `PRETTY_NAME` from `/etc/os-release` (or Win/Mac/Linux) |
  | `pirev` | Raspberry Pi board revision (ARM only) |

- The reply is used for more than discovery:
  - `versions[<channel>]` drives the update check on ARM
    (`discovery.cpp:390-430`);
  - the `Date` header can correct the local clock when NTP is off
    (`discovery.cpp:327-386`);
  - the **`X-AppEngine-CityLatLong`** header (IP geolocation, so the server
    runs on Google App Engine) sets the latitude and longitude of the
    daylight sensor the first time (`discovery.cpp:447-490`).
- If the announce fails more than 10 times in a row, the plugin falls back
  to `https://phoscon.de/discover` (`discovery.cpp:266-269`). It also tries
  to detect an HTTP proxy (`discovery.cpp:44-57`, `523-596`).
- You can switch it on or off with `PUT /api/<key>/config {"discovery": bool}`
  (docs *Configuration*; `rest_configuration.cpp:1919-1934`). `GET config`
  shows `discovery`, `announceurl` and `announceinterval`
  (`rest_configuration.cpp:997-1020`). This repo already models these
  fields: `packages/rest-client/src/gateway/schemas/configSchema.ts:108-117`.

### What `GET /discover` returns (client side)

From the docs (*Misc → Discovery*), quoted as is:

```json
[{
    "id": "E0:69:78:58:22:A4:32:CE",
    "internalipaddress": "192.168.192.34",
    "internalport": "8080",
    "macaddress": "E0:69:78:58:22:A4:32:CE",
    "name": "RaspBee GW"
}]
```

The docs say: "This returns a JSON array of all known gateways in the local
network". They also say it is "the only way to automatically discover the
gateway" for web apps. The *Getting started* page tells users to start
with this endpoint.

The server code is not public. How it groups gateways into a "local
network" is therefore **inferred**, not documented. Gateways send only their
private IP, and the client sends nothing. Grouping can then only use the
public source IP, the same way as Philips' `discovery.meethue.com`.

Points to watch when parsing:

- In the docs, `internalport` is a **string**. This repo's zod schema
  expects a `number` and also requires a **`publicipaddress`** that the docs
  do not show (`packages/rest-client/src/gateway/endpoints.ts:44-53`). If the
  real reply differs, parsing fails. The toolbox then quietly ignores the
  result (`apps/toolbox/src/machines/discovery.ts:66-73`). Make the schema
  more lenient: `z.coerce.number()` and an optional `publicipaddress`.
- `id` and `macaddress` hold the bridge ID (see the `mac` field in the
  announce).

### Reliability and limits

- **Live status**: on 2026-11-30, `GET https://phoscon.de/discover` returned
  `HTTP/1.1 502 Bad Gateway` (`Server: openresty`) twice, while other HTTPS
  sites were reachable. The service is a single third-party point of
  failure.
- It needs Internet access on the gateway *and* on the client, and both
  must leave through the same public IP. It fails with CGNAT (unrelated
  users may share an IP), a VPN on the client, separate WANs, or IPv6 paths
  that differ from IPv4.
- An entry is only as fresh as the interval: up to 45 min old after an IP
  change, and possibly kept after the gateway shuts down.
- It returns nothing if the user turned `discovery` off, or if the gateway
  runs in Docker or Home Assistant and reports an internal IP or port that
  the client cannot reach.
- No rate-limit or SLA is documented.

### Privacy implications

- Every 45 min, each gateway sends dresden elektronik its bridge ID, name,
  LAN IP and port, software and firmware versions, node count, uptime, OS
  name and Pi revision. Its public IP, and therefore a rough location, goes
  along. The server returns a city-level lat/long that the plugin stores.
- The `GET` is anonymous. Anyone behind the same public IP can see the
  gateway's name and LAN address. That is low risk on a home network, but
  real on CGNAT or shared networks.
- A client calling `GET` reveals only its public IP and User-Agent. A CLI
  should still **ask before** calling it (or offer `--no-cloud`), and should
  send no identifying header.

## 2. Local discovery methods

### SSDP / UPnP (supported, enabled by default)

From `upnp.cpp`:

- It is on unless deCONZ starts with `--upnp=0` (`upnp.cpp:30-35`). The
  socket binds UDP `0.0.0.0:1900` and joins `239.255.255.250`
  (`upnp.cpp:128-147`).
- The gateway multicasts `NOTIFY * ... NTS: ssdp:alive` every **20 s**
  (1 s during setup), three times each round: NT `upnp:rootdevice`,
  `uuid:<uuid>` and `urn:schemas-upnp-org:device:basic:1`
  (`upnp.cpp:118-196`).
- It answers `M-SEARCH *` when `ST` is `ssdp:all`, `upnp:rootdevice`,
  `uuid:<uuid>` or `urn:schemas-upnp-org:device:basic:1`
  (`upnp.cpp:219-305`).
- Headers in both the NOTIFY and the M-SEARCH reply:
  - `LOCATION: http://<ip>:<port>/description.xml`
  - `SERVER: Linux/3.14.0 UPnP/1.0 IpBridge/1.26.0`
  - `GWID.phoscon.de: <BRIDGEID>`
  - `hue-bridgeid: <BRIDGEID>`
  - `HTTPS.phoscon.de: <port>`, only in NOTIFY and only when HTTPS is
    enabled

  You can recognise a deCONZ gateway by `GWID.phoscon.de`. A real Hue
  bridge also sends `hue-bridgeid`.
- `GET /description.xml` returns a UPnP device description
  (`upnp.cpp:51-115`). It contains:
  - `URLBase` `http://<ip>:<port>/`
  - `friendlyName` `<name> (<ip>)`
  - `serialNumber` (6 first + 6 last characters of the bridge ID)
  - `UDN uuid:<uuid>`
  - `<deconz:info><httpsPort>` (namespace `urn:phoscon:device:deconz`)

  For Hue compatibility it pretends to be Philips: `manufacturer` "Royal
  Philips Electronics", `modelName` "Philips hue bridge 2015", `modelNumber`
  `BSB002`. Use the `deconz` namespace or `manufacturerURL`
  (dresden-elektronik.de) to tell it apart from a real Hue bridge.
- Limits (docs *Misc → Discovery*): multicast does not cross subnets, VLANs
  or some bridges/APs. Docker needs `network_mode: host`. A browser cannot
  do SSDP, but Node can (`dgram`).
- Side note: the plugin's own handling of incoming `NOTIFY` (to find peer
  gateways) is nested inside the `M-SEARCH` branch and never runs
  (`upnp.cpp:307`). It is also compiled only with `USE_GATEWAY_API`, which
  is `OFF` by default (`CMakeLists.txt:5`). None of this affects clients.

### mDNS / Zeroconf

The plugin source has no mDNS, Zeroconf, Avahi, Bonjour or `_hue._tcp` code:
a grep for these terms finds nothing. The docs do not mention it either. So
**mDNS is not a discovery method for deCONZ**. Hostnames such as
`homeassistant.local` resolve only because the host OS publishes them.

### Probing and scanning

- `GET /api/config` needs **no key**. It returns the basic config: `name`,
  `bridgeid`, `modelid` `deCONZ`, `swversion`, `apiversion`,
  `datastoreversion`, `mac`, `factorynew`, `replacesbridgeid`,
  `starterkitid` and `devicename` (`rest_configuration.cpp:667-671`,
  `1161-1190`, `1383+`). This makes a good "is this a deCONZ gateway?" probe.
- `GET /api/<invalid key>/config` also returns this basic set. This repo
  uses that to detect `authenticated: false` without a `whitelist`
  (`packages/rest-client/src/gateway/endpoints.ts:370-418`).
- The docs suggest `nmap -p 22 ... --open <subnet>/24`, but that finds every
  SSH host. Scanning the HTTP port with `GET /api/config` is more precise.
  Common ports: 80, 8080, 443, and 40850 for the Home Assistant add-on.

## 3. What this repo does today

- **`packages/rest-client/src/gateway/endpoints.ts:33-56`**: endpoint
  `discover` (`GET https://phoscon.de/discover`), with the schema mismatch
  described above.
- **`packages/rest-client/src/discovery.ts`** (`findGateway`): does no
  discovery itself. It receives a list of URIs and an optional API key and
  expected bridge ID, and calls `getConfig` on every URI in parallel. It
  resolves on the first authenticated success. Otherwise it returns the
  most useful error, in this order: `invalid_api_key` >
  `bridge_id_mismatch` > `unreachable`.
- **`apps/toolbox/src/machines/discovery.ts`** (xstate `discoveryMachine`):
  1. starts from fixed guesses: `http://localhost`, `:443`, `:8080`,
     `http://homeassistant.local:40850`,
     `http://core-deconz.local.hass.io:40850`;
  2. adds the URIs the user supplied;
  3. adds `http://<internalipaddress>:<internalport>` for each Phoscon
     result;
  4. probes all of them with `getConfig` (1.5 s timeout);
  5. groups the results by `bridgeid`.

  **No SSDP**: a browser cannot do it.
- **`apps/toolbox/src/components/form/form-gateway-credentials.vue:52-98`**
  supports three ways to get a key: `link_button`, install code (HMAC
  challenge) and gateway password (Basic). The `createAPIKey` endpoint
  builds the `Basic base64("delight:<pwd>")` header
  (`endpoints.ts:291-336`).
- **`packages/cli/src`**: has no discovery or API-key code yet.

## 4. Getting an API key from a CLI

`POST /api` with body `{"devicetype": "<≤40 chars>", "username"?: "<10–40
chars>"}`. On success the reply is `[{"success":{"username":"<key>"}}]`.
When the gateway is locked, the reply is **403** with error **101** "link
button not pressed" (docs *Configuration*; `rest_configuration.cpp:829-956`,
`authorisation.cpp:70-125`, `rest_api.h:43`).

The plugin checks the paths in this order:

1. **Gateway unlocked** (`gwLinkButton`), either from Phoscon → Settings →
   Gateway → Advanced → "Authenticate app" (60 s), or from
   `PUT /api/<key>/config {"unlock": seconds}` with a maximum of 600
   (`rest_configuration.cpp:1954-1981`, `MAX_UNLOCK_GATEWAY_TIME`). The
   second option needs a key already.
2. **Localhost**: the request comes from `127.0.0.1` *and* has a
   `Host: 127.0.0.1`/`localhost` header. Allowed by default; `--allow-local=0`
   turns it off (`rest_configuration.cpp:104`, `846`). A CLI running on the
   gateway host gets a key without any user action.
3. **HTTP Basic**: `Authorization: Basic base64("delight:<password>")`. The
   user name is always `delight`. The default password is `delight` until
   Phoscon setup changes it (`authorisation.cpp:32-64`, `72-93`; docs
   *Authorization*). `DELETE /api/config/password` resets it to the default,
   but only within 10 minutes of gateway start (docs *Configuration*).
4. **Install-code HMAC**:
   1. `GET /api/challenge` returns `{"challenge": "<hex sha256>"}`, limited
      to one call per 5 s (503 otherwise) (`rest_configuration.cpp:1624-1645`).
   2. Send `"hmac-sha256": hex(HMAC-SHA256(key = install code,
      msg = challenge))` in the body. The install code is the first 16 bytes
      of the adapter's security material. The toolbox sends it lowercased.
   3. The challenge stays valid for 10 min (`authorisation.cpp:95-120`).

   This path is not in the public docs.

Other behaviour:

- When `username` is supplied and already exists, the call returns it
  unchanged. Without `username`, a request with the same `devicetype`
  within 30 s returns the key created just before (Amazon Echo
  workaround). A new key is 10 hex characters
  (`rest_configuration.cpp:872-928`).
- **Do not** start `devicetype` with `iConnect`, `iConnectHue`, `Echo`,
  `Hue Essentials`, `hue_` or `Hue `. These prefixes switch the key to a
  Hue-emulation API mode (`authorisation.cpp:172-188`), and the
  `createAPIKey` TODO already warns about this. Something like
  `ddf-tools-cli#<hostname>` is fine.

### Suggested CLI flow

1. Discover:
   1. use `--gateway <url>` or the saved config if present;
   2. otherwise send an SSDP `M-SEARCH` (2–3 s), probe the toolbox
      guesses, and optionally call `phoscon.de/discover` (opt-out flag);
   3. check each candidate with `GET /api/config` and deduplicate by
      `bridgeid`.
2. Get a key:
   1. on localhost, try `POST /api` directly;
   2. else, if `--password` or a prompt gives a password, use Basic;
   3. else, print "Open Phoscon → Gateway → Advanced → Authenticate app".
      Then poll `POST /api` every 2 s for up to 60 s while the answer is
      error 101.
3. Store `{bridgeid, uri, apiKey}`. On later runs, use `findGateway` with
   the saved bridge ID, so that a changed IP comes back as
   `bridge_id_mismatch` or `unreachable` and triggers a new discovery.
