/**
 * Response schemas of the gateway endpoints, checked against
 * `deconz-rest-plugin` at `c12ae71`.
 *
 * Responses are checked permissively: a mismatch is reported through
 * `onResponseMismatch` and the data is returned anyway. The top level of each
 * resource is strict, so a field the plugin added since is reported too; the
 * values inside `state` and `config` depend on the device and stay open.
 */
import { z } from "zod";

const values = z.record(z.string(), z.unknown());
const id = z.string();

/** `rest_configuration.cpp · basicConfigToMap`: `GET /api/config`, without an API key. */
export const basicConfigSchema = z.strictObject({
  name: z.string(),
  datastoreversion: z.string(),
  swversion: z.string(),
  apiversion: z.string(),
  mac: z.string(),
  bridgeid: z.string(),
  factorynew: z.boolean(),
  replacesbridgeid: z.string().nullable(),
  modelid: z.string(),
  starterkitid: z.string(),
  devicename: z.string().optional(),
});

export const whitelistEntrySchema = z.object({
  "create date": z.string(),
  "last use date": z.string(),
  name: z.string(),
});

/** `rest_configuration.cpp · configToMap`: the gateway's configuration. */
export const configSchema = z.strictObject({
  ...basicConfigSchema.partial().shape,
  UTC: z.string().optional(),
  announceinterval: z.number().optional(),
  announceurl: z.string().optional(),
  backup: values.optional(),
  bridgeid: z.string(),
  devicename: z.string().optional(),
  dhcp: z.boolean().optional(),
  disablePermitJoinAutoOff: z.boolean().optional(),
  discovery: z.boolean().optional(),
  fwneedupdate: z.boolean().optional(),
  fwupdatestate: z.string().optional(),
  fwversion: z.string().optional(),
  fwversionupdate: z.string().optional(),
  gateway: z.string().optional(),
  groupdelay: z.number().optional(),
  homebridge: z.string().optional(),
  homebridgepin: z.string().nullable().optional(),
  homebridgeupdate: z.boolean().nullable().optional(),
  homebridgeupdateversion: z.string().nullable().optional(),
  homebridgeversion: z.string().nullable().optional(),
  internetservices: values.optional(),
  ipaddress: z.string().optional(),
  lightlastseeninterval: z.number().optional(),
  linkbutton: z.boolean().optional(),
  localtime: z.string().optional(),
  netmask: z.string().optional(),
  networkopenduration: z.number().optional(),
  ntp: z.string().optional(),
  otauactive: z.boolean().optional(),
  otaustate: z.string().optional(),
  panid: z.number().optional(),
  permitjoin: z.number().optional(),
  permitjoinfull: z.number().optional(),
  port: z.number().optional(),
  portalconnection: z.string().optional(),
  portalservices: z.boolean().optional(),
  portalstate: values.optional(),
  proxyaddress: z.string().optional(),
  proxyport: z.number().optional(),
  rfconnected: z.boolean().optional(),
  rgbwdisplay: z.string().optional(),
  runmode: z.string().optional(),
  swcommit: z.string().optional(),
  swupdate: values.optional(),
  swupdate2: values.optional(),
  system: z.string().optional(),
  timeformat: z.string().optional(),
  timezone: z.string().nullable().optional(),
  updatechannel: z.string().optional(),
  uuid: z.string().optional(),
  websocketnotifyall: z.boolean().optional(),
  websocketport: z.number().optional(),
  websocketport_wss: z.number().optional(),
  whitelist: z.record(z.string(), whitelistEntrySchema).optional(),
  wifi: z.string().optional(),
  wifiappw: z.string().optional(),
  wifiavailable: z.array(z.unknown()).optional(),
  wifichannel: z.union([z.string(), z.number()]).optional(),
  wificlientname: z.string().nullable().optional(),
  wificlientpw: z.string().optional(),
  wifiip: z.string().optional(),
  wifimgmt: z.number().optional(),
  wifiname: z.string().nullable().optional(),
  wifitype: z.string().optional(),
  zigbeechannel: z.number().optional(),
});

// The `attr/*` items of `resource.cpp`, shared by lights and sensors.
const deviceAttributes = {
  name: z.string(),
  type: z.string(),
  modelid: z.string().optional(),
  manufacturername: z.string().optional(),
  uniqueid: z.string().optional(),
  swversion: z.string().nullable().optional(),
  swconfigid: z.string().optional(),
  productid: z.string().optional(),
  productname: z.string().optional(),
  lastannounced: z.string().nullable().optional(),
  lastseen: z.string().nullable().optional(),
  nwkaddress: z.string().optional(),
  etag: z.string().optional(),
  capabilities: values.optional(),
  config: values.optional(),
  state: values.optional(),
  _links: values.optional(),
};

/** `rest_lights.cpp · lightToMap`. */
export const lightSchema = z.strictObject({
  ...deviceAttributes,
  hascolor: z.boolean().optional(),
  ctmax: z.number().optional(),
  ctmin: z.number().optional(),
  colorcapabilities: z.union([z.number(), z.array(z.string())]).optional(),
  powerup: z.number().optional(),
  poweronbri: z.number().optional(),
  poweronct: z.number().optional(),
  levelmin: z.number().optional(),
});

/** `rest_sensors.cpp · sensorToMap`. */
export const sensorSchema = z.strictObject({
  ...deviceAttributes,
  ep: z.number().optional(),
  mode: z.number().optional(),
  recycle: z.boolean().optional(),
});

/** `rest_groups.cpp · groupToMap`. */
export const groupSchema = z.strictObject({
  id: z.string().optional(),
  name: z.string(),
  type: z.string(),
  class: z.string().optional(),
  uniqueid: z.string().optional(),
  etag: z.string().optional(),
  action: values.optional(),
  state: values.optional(),
  lights: z.array(id),
  scenes: z.array(z.looseObject({ id, name: z.string() })).optional(),
  devicemembership: z.array(id).optional(),
  hidden: z.boolean().optional(),
  multideviceids: z.array(id).optional(),
  lightsequence: z.array(id).optional(),
});

/** One subdevice of `getDevice`: its attributes, then its items as `{ value, lastupdated }`. */
const subDeviceSchema = z.looseObject({ uniqueid: z.string(), type: z.string().optional() });

/** `rest_devices.cpp · getDevice`: a device, its DDF and its subdevices. */
export const deviceSchema = z.strictObject({
  uniqueid: z.string(),
  subdevices: z.array(subDeviceSchema),
  productid: z.string().optional(),
  ddf_policy: z.string().optional(),
  ddf_hash: z.string().optional(),
  name: z.string().optional(),
  manufacturername: z.string().optional(),
  modelid: z.string().optional(),
  swversion: z.string().optional(),
  lastseen: z.string().optional(),
  lastannounced: z.string().optional(),
});

/** `rest_devices.cpp · ddfSerializeV1`: a DDF, as the plugin runs it. */
export const ddfSchema = z.looseObject({
  schema: z.string().optional(),
  uuid: z.string().optional(),
  manufacturername: z.union([z.string(), z.array(z.string())]).optional(),
  modelid: z.union([z.string(), z.array(z.string())]).optional(),
  product: z.string().optional(),
  status: z.string().optional(),
  subdevices: z.array(values).optional(),
});

/**
 * One bundle of `rest_ddf.cpp · REST_DDF_GetDescriptors`: the bundle's `DESC`
 * chunk, and the hash of the whole file.
 */
export const ddfDescriptorSchema = z.looseObject({
  uuid: z.string().optional(),
  product: z.string().optional(),
  version_deconz: z.string().optional(),
  last_modified: z.string().optional(),
  device_identifiers: z.array(z.array(z.string())).optional(),
  file_hash: z.string(),
});

/** A page of descriptors, keyed by bundle hash; `next` is the next page, when there is one. */
export const ddfDescriptorsSchema = z
  .object({ next: z.number().optional() })
  .catchall(ddfDescriptorSchema);

const armModeSchema = z.enum(["disarmed", "armed_stay", "armed_night", "armed_away"]);

/** `rest_alarmsystems.cpp · alarmSystemToMap`. */
export const alarmSystemSchema = z.strictObject({
  name: z.string(),
  config: z.looseObject({ armmode: armModeSchema, configured: z.boolean() }),
  state: z.looseObject({
    armstate: z.enum([
      "disarmed",
      "armed_stay",
      "armed_night",
      "armed_away",
      "exit_delay",
      "entry_delay",
      "in_alarm",
      "arming_stay",
      "arming_night",
      "arming_away",
    ]),
    seconds_remaining: z.number(),
  }),
  devices: z.record(z.string(), z.looseObject({ armmask: z.string() })),
});

/** `rest_touchlink.cpp · getTouchlinkScanResults`. */
export const touchlinkScanSchema = z.strictObject({
  scanstate: z.enum(["scanning", "idle"]),
  lastscan: z.string(),
  result: z.record(
    z.string(),
    z.looseObject({
      address: z.string(),
      factorynew: z.boolean(),
      rssi: z.number(),
      channel: z.number(),
      panid: z.number(),
    }),
  ),
});

const capacity = z.looseObject({ available: z.number(), total: z.number() });

/** `rest_capabilities.cpp · getCapabilities`. */
export const capabilitiesSchema = z.looseObject({
  lights: capacity,
  sensors: capacity,
  groups: capacity,
  scenes: capacity,
  schedules: capacity,
  rules: capacity,
  resourcelinks: capacity,
  streaming: z.looseObject({ available: z.number(), total: z.number(), channels: z.number() }),
  timezones: z.object({ values: z.array(z.string()) }),
});

/** `rest_groups.cpp · getAllScenes`: one scene of a group's list. */
export const sceneSummarySchema = z.strictObject({
  name: z.string(),
  lights: z.array(id),
  transitiontime: z.number(),
});

/** `rest_groups.cpp · getSceneAttributes`: a scene, with the state it saves for each light. */
export const sceneSchema = z.strictObject({
  name: z.string(),
  lights: z.array(
    z.strictObject({
      id,
      on: z.boolean(),
      bri: z.number(),
      // The color fields are only sent for lights with color, by `colormode`.
      x: z.number().optional(),
      y: z.number().optional(),
      ct: z.number().optional(),
      hue: z.number().optional(),
      sat: z.number().optional(),
      colormode: z.string().optional(),
      transitiontime: z.number(),
    }),
  ),
  /** `Scene::State`: 0 for a normal scene. */
  state: z.number(),
});

/** `rule.cpp · RuleCondition`: the operators a rule condition accepts. */
export const ruleOperatorSchema = z.enum([
  "eq",
  "ne",
  "gt",
  "lt",
  "dx",
  "ddx",
  "in",
  "not in",
  "stable",
]);

/** A request the gateway sends to itself, for a rule action or a schedule command. */
export const requestMethodSchema = z.enum(["PUT", "POST", "DELETE", "GET"]);

/**
 * A rule condition, as sent to `POST /rules` (`rule.cpp · RuleCondition`): a
 * resource item, an operator, and the value to compare with. `dx` and
 * `ddx`/`stable` without a value fire on any change; `ddx`/`stable` take a
 * duration (`PT00:00:30`), `in`/`not in` a time range (`T08:00:00/T20:00:00`).
 */
export const ruleConditionSchema = z.strictObject({
  address: z
    .string()
    .regex(
      /^\/(sensors|config|groups|lights|alarmsystems)\/.+/,
      "start with /sensors, /config, /groups, /lights or /alarmsystems",
    ),
  operator: ruleOperatorSchema,
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
});

/**
 * A rule action (`rest_rules.cpp · checkActions`): a request on a resource
 * (`/groups/1/action`) or a webhook (`http…`), with a JSON object as body.
 */
export const ruleActionSchema = z.strictObject({
  address: z
    .string()
    .regex(
      /^(\/[^/]+\/.+|https?:\/\/.+)$/,
      "give a resource path (/groups/1/action) or a webhook URL",
    ),
  method: requestMethodSchema,
  body: values,
});

/** `rest_rules.cpp · ruleToMap`: condition values come back as strings. */
export const ruleSchema = z.strictObject({
  name: z.string(),
  owner: z.string(),
  created: z.string(),
  lasttriggered: z.string(),
  timestriggered: z.number(),
  status: z.string(),
  periodic: z.number(),
  etag: z.string(),
  conditions: z.array(
    z.strictObject({ address: z.string(), operator: z.string(), value: z.string().optional() }),
  ),
  actions: z.array(z.strictObject({ address: z.string(), method: z.string(), body: values })),
});

/**
 * The request a schedule sends (`rest_schedules.cpp · jsonToSchedule`), with
 * the API key in its address (`/api/<key>/groups/1/action`). The gateway only
 * runs requests on lights, groups and sensors (`scheduleTimerFired`).
 */
export const scheduleCommandSchema = z.strictObject({
  address: z
    .string()
    .regex(
      /^\/api\/[^/]+\/(lights|groups|sensors)\/.+/,
      "give a light, group or sensor path with the API key, as /api/<key>/groups/1/action",
    ),
  method: requestMethodSchema,
  body: values,
});

const clock = String.raw`\d\d:\d\d:\d\d`;

/**
 * When a schedule runs (`rest_schedules.cpp · jsonToSchedule`): once at a date
 * (`2026-01-01T07:00:00`), weekly (`W124/T07:00:00`, a bitmap of days with
 * Monday = 64), after a delay (`PT00:10:00`) or every delay (`R/PT00:10:00`,
 * `R05/PT00:10:00` for 5 times). Each form takes an optional random spread
 * (`A00:15:00`).
 */
export const scheduleTimeSchema = z
  .string()
  .regex(
    new RegExp(
      String.raw`^(\d{4}-\d\d-\d\dT${clock}|W([1-9]\d?|1[01]\d|12[0-7])/T${clock}|PT${clock}|R\d{0,2}/PT${clock})(A${clock})?$`,
    ),
    "use 2026-01-01T07:00:00, W124/T07:00:00, PT00:10:00 or R/PT00:10:00, optionally followed by A00:15:00",
  );

/** `rest_schedules.cpp · getScheduleAttributes`. */
export const scheduleSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  command: z.object({ address: z.string(), method: z.string(), body: values }),
  time: z.string(),
  localtime: z.string().optional(),
  starttime: z.string().optional(),
  created: z.string().optional(),
  status: z.string(),
  activation: z.string(),
  autodelete: z.boolean(),
  etag: z.string(),
});

/** The resources a resource link groups, by path (`/sensors/2`, `/rules/1`). */
export const resourcePathSchema = z
  .string()
  .regex(/^\/[a-z]+\/[^/]+/, "give a resource path, as /sensors/2");

/** `rest_resourcelinks.cpp · getResourcelinks`: the stored body, with `type` and `owner`. */
export const resourcelinkSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  type: z.string(),
  classid: z.number(),
  owner: z.string(),
  recycle: z.boolean(),
  links: z.array(z.string()),
});

/** A collection keyed by resource id: `{ "1": {…}, "2": {…} }`. */
export const collectionOf = <T extends z.ZodType>(item: T) => z.record(id, item);

/** `getLightData`, `getSensorData`: the history of a state item, oldest first. */
export const historySchema = z.array(values);

/** Hue-style results after normalization: the changed values, keyed by name. */
export const changesSchema = values;
