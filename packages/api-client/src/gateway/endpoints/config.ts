/**
 * The gateway's configuration, its API keys and its maintenance actions.
 * Checked against `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint, type ParamDefinitions } from "../../core/endpoint.js";
import { atLeastOneField, optional, required } from "./params.js";
import {
  basicConfigSchema,
  changesSchema,
  collectionOf,
  configSchema,
  groupSchema,
  lightSchema,
  sensorSchema,
} from "../schemas.js";

const category = "Configuration";

// rest_configuration.cpp · getFullState
export const fullState = defineEndpoint({
  method: "GET",
  path: "",
  category,
  destructive: false,
  description:
    "Get the whole state of the gateway: its configuration, lights, groups, sensors, schedules, rules and resource links.",
  params: {},
  response: {
    type: "json",
    schema: z.looseObject({
      config: configSchema,
      lights: collectionOf(lightSchema),
      groups: collectionOf(groupSchema),
      sensors: collectionOf(sensorSchema),
      schedules: z.record(z.string(), z.unknown()),
      rules: z.record(z.string(), z.unknown()),
      resourcelinks: z.record(z.string(), z.unknown()).optional(),
    }),
  },
});

// rest_configuration.cpp · getBasicConfig
export const getBasic = defineEndpoint({
  method: "GET",
  path: "/api/config",
  category,
  destructive: false,
  description:
    "Get the gateway's name, versions and bridge ID. Needs no API key: use it to identify a gateway.",
  params: {},
  response: { type: "json", schema: basicConfigSchema },
});

// rest_configuration.cpp · getConfig
export const get = defineEndpoint({
  method: "GET",
  path: "/config",
  category,
  destructive: false,
  description: "Get the gateway's configuration.",
  params: {},
  response: { type: "json", schema: configSchema },
});

// rest_configuration.cpp · modifyConfig
export const update = defineEndpoint({
  method: "PUT",
  path: "/config",
  category,
  destructive: false,
  description:
    "Change the gateway's configuration. Only the given fields change; the gateway ignores fields it does not know.",
  params: {
    name: optional(z.string().max(16), "The gateway's name.", "Phoscon-GW"),
    discovery: optional(z.boolean(), "Announce the gateway on the Phoscon discovery service."),
    groupdelay: optional(
      z.number().int().min(0).max(5000),
      "Milliseconds between two group commands.",
    ),
    lightlastseeninterval: optional(
      z.number().int().min(1).max(65535),
      "Seconds between two `lastseen` updates of a light.",
    ),
    networkopenduration: optional(
      z.number().int().min(0).max(65535),
      "Seconds the Zigbee network stays open when joining is allowed.",
    ),
    otauactive: optional(z.boolean(), "Allow over-the-air updates of devices."),
    permitjoin: optional(
      z.number().int().min(0).max(255),
      "Open the Zigbee network to new devices for this many seconds (0 closes it, 255 keeps it open).",
      60,
    ),
    disablePermitJoinAutoOff: optional(
      z.boolean(),
      "Stop closing the Zigbee network automatically.",
    ),
    rfconnected: optional(z.boolean(), "Bring the Zigbee network up (true) or down (false)."),
    timeformat: optional(z.enum(["12h", "24h"]), "The time format offered to applications."),
    timezone: optional(z.string(), "The gateway's time zone.", "Europe/Paris"),
    UTC: optional(z.string(), "The gateway's UTC time (`YYYY-MM-DDThh:mm:ss`)."),
    utc: optional(z.string(), "Same as `UTC`."),
    localtime: optional(z.string(), "The gateway's local time (`YYYY-MM-DDThh:mm:ss`)."),
    unlock: optional(
      z.number().int().min(0).max(600),
      "Unlock the gateway for this many seconds, so that an application can create an API key.",
      60,
    ),
    updatechannel: optional(z.enum(["stable", "alpha", "beta"]), "The software update channel."),
    websocketnotifyall: optional(z.boolean(), "Send every state change on the websocket."),
    zigbeechannel: optional(
      z.union([z.literal(11), z.literal(15), z.literal(20), z.literal(25)]),
      "The Zigbee channel.",
    ),
    homebridgeupdate: optional(z.boolean(), "Let the gateway update Homebridge."),
    rgbwdisplay: optional(z.string(), "How RGBW lights are shown in Phoscon."),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_configuration.cpp · createUser
export const createApiKey = defineEndpoint({
  method: "POST",
  path: "/api",
  category,
  destructive: false,
  internal: true,
  description:
    "Create an API key. The gateway must be unlocked (Phoscon › Gateway › Authenticate app), or the request must carry the admin password or an install code response; use `createApiKey`.",
  params: {
    devicetype: required(
      z.string().min(1),
      "The name of the application asking for a key.",
      "my-app",
    ),
    username: optional(z.string().min(10), "The key to create, instead of a random one."),
    "hmac-sha256": optional(
      z.string(),
      "HMAC-SHA256 of the current challenge, keyed with the install code.",
    ),
  },
  response: { type: "json", schema: z.object({ username: z.string() }) },
});

// rest_configuration.cpp · getChallenge
export const getChallenge = defineEndpoint({
  method: "GET",
  path: "/api/challenge",
  category,
  destructive: false,
  internal: true,
  description: "Get a challenge to answer with the install code, to create an API key.",
  params: {},
  response: { type: "json", schema: z.object({ challenge: z.string() }) },
});

// rest_configuration.cpp · deleteUser
export const deleteApiKey = defineEndpoint({
  method: "DELETE",
  path: "/config/whitelist/:key",
  category,
  destructive: true,
  internal: true,
  description: "Revoke an API key.",
  params: {
    key: {
      in: "path",
      schema: z.string().min(1),
      description: "The API key to revoke.",
      secret: true,
    },
  },
  response: { type: "json", schema: z.unknown() },
});

// rest_configuration.cpp · changePassword
export const password = defineEndpoint({
  method: "PUT",
  path: "/config/password",
  category,
  destructive: false,
  description: "Change the admin password of the gateway (used by Phoscon and to create API keys).",
  params: {
    username: required(z.string(), "The admin user name.", "delight"),
    oldhash: required(z.string().min(1), "Base64 of `<username>:<old password>`."),
    newhash: required(z.string().min(1), "Base64 of `<username>:<new password>`."),
  },
  response: { type: "json", schema: changesSchema },
});

// rest_configuration.cpp · deletePassword
export const resetPassword = defineEndpoint({
  method: "DELETE",
  path: "/api/config/password",
  category,
  destructive: true,
  description:
    "Reset the admin password to its default. The gateway only accepts it from its own host, within 10 minutes of starting.",
  params: {},
  response: { type: "empty" },
});

const action = (
  name: string,
  description: string,
  destructive: boolean,
  params: ParamDefinitions = {},
) =>
  defineEndpoint({
    method: "POST",
    path: `/config/${name}`,
    category,
    destructive,
    description,
    params,
    response: { type: "json", schema: changesSchema },
  });

// rest_configuration.cpp · updateSoftware
export const updateSoftware = action(
  "update",
  "Install the available software update. On ARM gateways the result also carries `swupdate2.state`.",
  false,
);

// rest_configuration.cpp · updateFirmware
export const updateFirmware = action(
  "updatefirmware",
  "Flash the available Zigbee firmware update.",
  false,
);

// rest_configuration.cpp · exportConfig
const exportConfig = action(
  "export",
  "Prepare a backup of the gateway's configuration, to download from Phoscon.",
  false,
);

// rest_configuration.cpp · importConfig
const importConfig = action(
  "import",
  "Restore the backup uploaded to the gateway, then restart.",
  true,
);

// rest_configuration.cpp · resetConfig
export const reset = action("reset", "Reset the gateway to factory settings.", true, {
  resetGW: optional(z.boolean(), "Reset the Zigbee network settings too.", false),
  deleteDB: optional(z.boolean(), "Delete the database (devices, groups, rules…).", false),
});

// rest_configuration.cpp · restartGateway
export const restart = action("restart", "Restart the gateway's host.", true);

// rest_configuration.cpp · restartApp
export const restartApp = action("restartapp", "Restart deCONZ.", true);

// rest_configuration.cpp · shutDownGateway
export const shutdown = action("shutdown", "Shut the gateway's host down.", true);

// rest_configuration.cpp · scanWifiNetworks
export const wifiScan = action(
  "wifiscan",
  "Scan the Wi-Fi networks around the gateway (Raspberry Pi only).",
  false,
);

// rest_configuration.cpp · getWifiState
export const getWifi = defineEndpoint({
  method: "GET",
  path: "/config/wifi",
  category,
  destructive: false,
  description: "Get the Wi-Fi state of the gateway (Raspberry Pi only).",
  params: {},
  response: { type: "json", schema: z.record(z.string(), z.unknown()) },
});

// rest_configuration.cpp · configureWifi
export const wifi = defineEndpoint({
  method: "PUT",
  path: "/config/wifi",
  category,
  destructive: false,
  description: "Configure the gateway's Wi-Fi (Raspberry Pi only).",
  params: {
    type: optional(z.enum(["accesspoint", "client"]), "Access point or client mode.", "client"),
    name: optional(z.string(), "The network name (SSID)."),
    password: { ...optional(z.string(), "The network password."), secret: true },
    wifi: optional(
      z.enum(["configured", "not-configured", "new-configured", "deactivated"]),
      "Turn Wi-Fi on or off.",
    ),
    pageactive: optional(z.boolean(), "Whether the Wi-Fi page of Phoscon is open."),
  },
  response: { type: "json", schema: changesSchema },
});

// rest_configuration.cpp · restoreWifiConfig
export const wifiRestore = defineEndpoint({
  method: "PUT",
  path: "/config/wifi/restore",
  category,
  destructive: true,
  description: "Restore the gateway's previous Wi-Fi configuration (Raspberry Pi only).",
  params: {},
  response: { type: "json", schema: changesSchema },
});

// rest_configuration.cpp · getZigbeeConfig
export const getZigbee = defineEndpoint({
  method: "GET",
  path: "/config/zigbee",
  category,
  destructive: false,
  description: "Get the Zigbee network configurations the firmware holds.",
  params: {},
  response: { type: "json", schema: z.unknown() },
});

// rest_configuration.cpp · putZigbeeConfig
export const zigbee = defineEndpoint({
  method: "PUT",
  path: "/config/zigbee/:id",
  category,
  destructive: true,
  description:
    "Write a Zigbee network configuration saved by the gateway (see `getZigbee`) back into the firmware. Devices may have to rejoin.",
  params: {
    id: {
      in: "path",
      schema: z.string().min(1),
      description: "The id of the saved configuration, from `getZigbee`.",
      sample: "1",
    },
  },
  response: { type: "json", schema: z.unknown() },
});

// rest_configuration.cpp · resetHomebridge
export const homebridgeReset = defineEndpoint({
  method: "PUT",
  path: "/config/homebridge/reset",
  category,
  destructive: true,
  description: "Reset Homebridge on the gateway (pairing and configuration).",
  params: {},
  response: { type: "json", schema: changesSchema },
});

// de_web_plugin.cpp · fileupload
export const uploadBackup = defineEndpoint({
  method: "POST",
  path: "/api/fileupload",
  category,
  destructive: false,
  internal: true,
  description:
    "Upload a backup (`deCONZ.tar.gz`) to the gateway, without an API key; restore it with `import`.",
  params: {
    file: {
      in: "form",
      schema: z.union([
        z.instanceof(Blob),
        z.object({ name: z.string().min(1), content: z.instanceof(Blob) }),
      ]),
      description: "The backup file.",
    },
  },
  response: { type: "empty" },
});

export { exportConfig as export, importConfig as import };
