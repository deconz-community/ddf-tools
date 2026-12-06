/**
 * Sensors: switches, motion, temperature, thermostats and other inputs, plus
 * the virtual (CLIP) sensors applications create. Checked against
 * `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { atLeastOneField, historyQuery, optional, required, resourceId } from "./params.js";
import { changesSchema, collectionOf, historySchema, sensorSchema } from "../schemas.js";

const category = "Sensors";
const events = "sensors";
const columns = ["id", "name", "type", "manufacturername", "modelid"];

const sensorId = resourceId("sensor", "The sensor's id.");

type ItemKind = "boolean" | "number" | "string";
const kinds = { boolean: z.boolean(), number: z.number(), string: z.string() } as const;

/** Body parameters for resource items, by name and value kind. */
function itemParams<const T extends Record<string, ItemKind>>(items: T, resource: string) {
  return Object.fromEntries(
    Object.entries(items).map(([name, kind]) => [
      name,
      optional(kinds[kind], `The \`${resource}/${name}\` item, when the sensor has it.`),
    ]),
  ) as unknown as {
    [K in keyof T]: {
      in: "body";
      schema: z.ZodOptional<(typeof kinds)[T[K]]>;
      description: string;
    };
  };
}

// The writable `config/*` items of `resource.cpp`; which ones a sensor has depends on the device.
const CONFIG_ITEMS = {
  alarmsystemid: "number",
  alert: "string",
  allowtouchlink: "boolean",
  armed_away_entry_delay: "number",
  armed_away_exit_delay: "number",
  armed_away_trigger_duration: "number",
  armed_night_entry_delay: "number",
  armed_night_exit_delay: "number",
  armed_night_trigger_duration: "number",
  armed_stay_entry_delay: "number",
  armed_stay_exit_delay: "number",
  armed_stay_trigger_duration: "number",
  armmode: "string",
  battery: "number",
  battery_bis: "number",
  checkin: "number",
  clickmode: "string",
  controlsequence: "number",
  coolsetpoint: "number",
  delay: "number",
  detectionrange: "number",
  devicemode: "string",
  devicemode_bis: "string",
  disarmed_entry_delay: "number",
  disarmed_exit_delay: "number",
  displayflipped: "boolean",
  duration: "number",
  externalsensortemp: "number",
  externalwindowopen: "boolean",
  fanmode: "string",
  filterlifetime: "number",
  group: "string",
  heatsetpoint: "number",
  hostflags: "number",
  humiditymaxthreshold: "number",
  humidityminthreshold: "number",
  interfacemode: "number",
  lat: "string",
  ledindication: "boolean",
  loadbalancing: "boolean",
  localtime: "string",
  lock: "boolean",
  locked: "boolean",
  long: "string",
  melody: "number",
  mode: "string",
  mountingmode: "boolean",
  offset: "number",
  on: "boolean",
  preset: "string",
  pulseconfiguration: "number",
  radiatorcovered: "boolean",
  reachable: "boolean",
  reportgrid: "boolean",
  resetpresence: "boolean",
  restart_device: "boolean",
  reversed: "boolean",
  schedule_on: "boolean",
  selftest: "boolean",
  sensitivity: "number",
  sensitivity_bis: "number",
  sensitivitymax: "number",
  setvalve: "boolean",
  spatial_learning: "boolean",
  speed: "number",
  sunriseoffset: "number",
  sunsetoffset: "number",
  swingmode: "string",
  temperature: "number",
  temperaturemaxthreshold: "number",
  temperaturemeasurement: "string",
  temperatureminthreshold: "number",
  tholddark: "number",
  tholdoffset: "number",
  triggerdistance: "string",
  triggerdistance_bis: "string",
  tuya_unlock: "boolean",
  ubisys_j1_additionalsteps: "number",
  ubisys_j1_configurationandstatus: "number",
  ubisys_j1_inactivepowerthreshold: "number",
  ubisys_j1_installedclosedlimitlift: "number",
  ubisys_j1_installedclosedlimittilt: "number",
  ubisys_j1_installedopenlimitlift: "number",
  ubisys_j1_installedopenlimittilt: "number",
  ubisys_j1_lifttotilttransitionsteps: "number",
  ubisys_j1_lifttotilttransitionsteps2: "number",
  ubisys_j1_mode: "number",
  ubisys_j1_startupsteps: "number",
  ubisys_j1_totalsteps: "number",
  ubisys_j1_totalsteps2: "number",
  ubisys_j1_turnaroundguardtime: "number",
  ubisys_j1_windowcoveringtype: "number",
  unoccupiedheatsetpoint: "number",
  url: "string",
  usertest: "boolean",
  volume: "number",
  windowcoveringtype: "number",
  windowopen_set: "boolean",
  windowopendetectionenabled: "boolean",
} as const;

// The `state/*` items `changeSensorState` accepts on CLIP sensors.
const STATE_ITEMS = {
  buttonevent: "number",
  presence: "boolean",
  open: "boolean",
  flag: "boolean",
  status: "number",
  temperature: "number",
  humidity: "number",
  pressure: "number",
  lightlevel: "number",
  lux: "number",
  dark: "boolean",
  daylight: "boolean",
  localtime: "string",
  alarm: "boolean",
  carbonmonoxide: "boolean",
  fire: "boolean",
  water: "boolean",
  vibration: "boolean",
  tampered: "boolean",
  lowbattery: "boolean",
  consumption: "number",
  power: "number",
  voltage: "number",
  current: "number",
} as const;

// rest_sensors.cpp · getAllSensors
export const list = defineEndpoint({
  method: "GET",
  path: "/sensors",
  category,
  events,
  destructive: false,
  display: { columns },
  description: "List the sensors, keyed by id.",
  params: {},
  response: { type: "json", schema: collectionOf(sensorSchema) },
});

// rest_sensors.cpp · getSensor
export const get = defineEndpoint({
  method: "GET",
  path: "/sensors/:id",
  category,
  events,
  destructive: false,
  description: "Get a sensor.",
  params: { id: sensorId },
  response: { type: "json", schema: sensorSchema },
});

// rest_sensors.cpp · createSensor
export const create = defineEndpoint({
  method: "POST",
  path: "/sensors",
  category,
  events,
  destructive: false,
  description: "Create a virtual (CLIP) sensor that applications can update.",
  params: {
    name: required(z.string().min(1), "The sensor's name.", "Virtual switch"),
    type: required(
      z.string().regex(/^CLIP/),
      "The CLIP sensor type (`CLIPSwitch`, `CLIPPresence`, `CLIPGenericFlag`…).",
      "CLIPGenericFlag",
    ),
    modelid: required(z.string(), "The model id.", "virtual"),
    manufacturername: required(z.string(), "The manufacturer name.", "ddf-tools"),
    swversion: required(z.string(), "The software version.", "1.0"),
    uniqueid: required(z.string(), "A unique id.", "virtual-flag-1"),
    recycle: optional(z.boolean(), "Let the gateway delete the sensor when no rule uses it."),
    state: optional(z.record(z.string(), z.unknown()), "The initial state."),
    config: optional(z.record(z.string(), z.unknown()), "The initial configuration."),
  },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_sensors.cpp · searchNewSensors
export const search = defineEndpoint({
  method: "POST",
  path: "/sensors",
  category,
  events,
  destructive: false,
  description: "Open the network to find new sensors; read them with `getNew`.",
  params: {},
  response: { type: "json", schema: changesSchema },
});

// rest_sensors.cpp · getNewSensors
export const getNew = defineEndpoint({
  method: "GET",
  path: "/sensors/new",
  category,
  events,
  destructive: false,
  description: "Get the sensors found by the last search, and when it ran (`lastscan`).",
  params: {},
  response: { type: "json", schema: z.looseObject({ lastscan: z.string() }) },
});

// rest_sensors.cpp · updateSensor
export const update = defineEndpoint({
  method: "PUT",
  path: "/sensors/:id",
  category,
  events,
  destructive: false,
  description: "Rename a sensor or change its mode.",
  params: {
    id: sensorId,
    name: optional(z.string().min(1).max(32), "The sensor's name.", "Hall motion"),
    mode: optional(z.number().int(), "The operating mode of a switch that has several."),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_sensors.cpp · deleteSensor
const remove = defineEndpoint({
  method: "DELETE",
  path: "/sensors/:id",
  category,
  events,
  destructive: true,
  description:
    "Delete a sensor. With `reset`, the device also leaves the network and resets to factory settings.",
  params: {
    id: sensorId,
    reset: optional(z.boolean(), "Also make the device leave the network and reset.", false),
  },
  response: { type: "json", schema: z.unknown() },
});

// rest_sensors.cpp · changeSensorConfig
export const setConfig = defineEndpoint({
  method: "PUT",
  path: "/sensors/:id/config",
  category,
  events,
  destructive: false,
  description:
    "Change a sensor's configuration. Which fields apply depends on the device: read them with `get`.",
  params: {
    id: sensorId,
    ...itemParams(CONFIG_ITEMS, "config"),
    schedule: optional(
      z.record(z.string(), z.unknown()),
      "A thermostat's weekly schedule, keyed by weekday pattern (`W124`).",
    ),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_sensors.cpp · changeSensorState
export const setState = defineEndpoint({
  method: "PUT",
  path: "/sensors/:id/state",
  category,
  events,
  destructive: false,
  description: "Change the state of a virtual (CLIP) sensor.",
  params: { id: sensorId, ...itemParams(STATE_ITEMS, "state") },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_sensors.cpp · getSensorData
export const data = defineEndpoint({
  method: "GET",
  path: "/sensors/:id/data",
  category,
  events,
  destructive: false,
  description: "Get the recorded history of a sensor's state, oldest first.",
  params: {
    id: sensorId,
    ...historyQuery,
  },
  response: { type: "json", schema: historySchema },
});

const weekdays = {
  in: "path",
  schema: z.string().regex(/^W(12[0-7]|1[01]\d|[1-9]\d?)$/),
  description:
    "The days, as `W` and a bitmap from 1 to 127 (Monday = 1, Tuesday = 2… Sunday = 64): `W127` is every day.",
  sample: "W127",
} as const;

const transition = z.strictObject({
  localtime: z.string().regex(/^T\d{2}:\d{2}$/),
  heatsetpoint: z.number().int(),
});

// rest_sensors.cpp · changeThermostatSchedule
export const setSchedule = defineEndpoint({
  method: "POST",
  path: "/sensors/:id/config/schedule/:weekdays",
  category,
  events,
  destructive: false,
  description: "Set a thermostat's transitions for some days of the week.",
  params: {
    id: sensorId,
    weekdays,
    transitions: {
      in: "json",
      schema: z.array(transition).min(1),
      description: 'The transitions of those days: `{ localtime: "Thh:mm", heatsetpoint }`.',
      sample: [{ localtime: "T06:00", heatsetpoint: 2100 }],
    },
  },
  response: { type: "json", schema: z.unknown() },
});

// rest_sensors.cpp · changeThermostatSchedule
export const deleteSchedule = defineEndpoint({
  method: "DELETE",
  path: "/sensors/:id/config/schedule/:weekdays",
  category,
  events,
  destructive: true,
  description: "Clear a thermostat's transitions for some days of the week.",
  params: { id: sensorId, weekdays },
  response: { type: "json", schema: z.unknown() },
});

export { remove as delete };
