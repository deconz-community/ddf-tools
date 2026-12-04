/**
 * Alarm systems: their configuration, the devices that arm or trigger them,
 * and their arm modes. The plugin creates the first one itself; it cannot be
 * created through the API (501).
 * Checked against `deconz-rest-plugin` at `c12ae71`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { atLeastOneField, optional, required, resourceId } from "./params.js";
import { alarmSystemSchema, collectionOf } from "../schemas.js";

const category = "Alarm systems";
const events = "alarmsystems";

const alarmSystemId = resourceId("alarmsystem", "The alarm system's id.");

const deviceUniqueId = {
  in: "path",
  schema: z.string().min(1),
  description: "The uniqueid of the sensor or light (`00:11:22:33:44:55:66:77-01-0500`).",
  knownParam: "sensor/uniqueid",
  sample: "00:11:22:33:44:55:66:77-01-0500",
} as const;

const code0 = {
  ...required(z.string().min(4).max(16), "The alarm system's PIN code."),
  secret: true,
} as const;

// rest_alarmsystems.cpp · getAllAlarmSystems
export const list = defineEndpoint({
  method: "GET",
  path: "/alarmsystems",
  category,
  events,
  destructive: false,
  display: { columns: ["id", "name", "state.armstate", "config.armmode"] },
  description: "List the alarm systems, keyed by id.",
  params: {},
  response: { type: "json", schema: collectionOf(alarmSystemSchema) },
});

// rest_alarmsystems.cpp · getAlarmSystem
export const get = defineEndpoint({
  method: "GET",
  path: "/alarmsystems/:id",
  category,
  events,
  destructive: false,
  description: "Get an alarm system, its configuration, state and devices.",
  params: { id: alarmSystemId },
  response: { type: "json", schema: alarmSystemSchema },
});

// rest_alarmsystems.cpp · putAlarmSystemAttributes
export const update = defineEndpoint({
  method: "PUT",
  path: "/alarmsystems/:id",
  category,
  events,
  destructive: false,
  description: "Rename an alarm system.",
  params: {
    id: alarmSystemId,
    name: required(z.string().min(1).max(32), "The alarm system's name.", "Home"),
  },
  response: { type: "json", schema: z.object({ name: z.string() }) },
});

const delay = (description: string) =>
  optional(z.number().int().min(0).max(255), `${description}, in seconds.`);

// rest_alarmsystems.cpp · putAlarmSystemConfig
export const setConfig = defineEndpoint({
  method: "PUT",
  path: "/alarmsystems/:id/config",
  category,
  events,
  destructive: false,
  description: "Set the PIN code and the delays of an alarm system.",
  params: {
    id: alarmSystemId,
    code0: { ...code0, schema: code0.schema.optional() },
    disarmed_entry_delay: delay("The entry delay when disarmed"),
    disarmed_exit_delay: delay("The exit delay when disarmed"),
    armed_away_entry_delay: delay("The entry delay when armed away"),
    armed_away_exit_delay: delay("The exit delay before arming away"),
    armed_away_trigger_duration: delay("How long an alarm lasts when armed away"),
    armed_stay_entry_delay: delay("The entry delay when armed stay"),
    armed_stay_exit_delay: delay("The exit delay before arming stay"),
    armed_stay_trigger_duration: delay("How long an alarm lasts when armed stay"),
    armed_night_entry_delay: delay("The entry delay when armed night"),
    armed_night_exit_delay: delay("The exit delay before arming night"),
    armed_night_trigger_duration: delay("How long an alarm lasts when armed night"),
  },
  refine: atLeastOneField,
  response: {
    type: "json",
    schema: z.record(z.string(), z.union([z.boolean(), z.number()])),
  },
});

// rest_alarmsystems.cpp · putAlarmSystemDevice
export const addDevice = defineEndpoint({
  method: "PUT",
  path: "/alarmsystems/:id/device/:uniqueid",
  category,
  events,
  destructive: false,
  description:
    "Add a device to an alarm system: a sensor or light that triggers it in the modes of `armmask`, or a keypad or key fob that arms it.",
  params: {
    id: alarmSystemId,
    uniqueid: deviceUniqueId,
    armmask: optional(
      z.string().regex(/^[ASN]+$/),
      "The modes in which the device triggers the alarm: `A` (away), `S` (stay), `N` (night). Required unless `keypad`.",
      "AS",
    ),
    trigger: optional(
      z.enum(["state/presence", "state/vibration", "state/open", "state/buttonevent", "state/on"]),
      "The item that triggers the alarm; chosen by the gateway when omitted.",
    ),
    keypad: optional(
      z.boolean(),
      "The device is an IAS ACE keypad or key fob: it arms the system and needs no `armmask`. The gateway ignores this field.",
    ),
  },
  refine: {
    check: (params) => params.keypad === true || params.armmask !== undefined,
    message: "give `armmask`, or `keypad: true` for a keypad or key fob.",
  },
  response: { type: "json", schema: z.object({ added: z.string() }) },
});

// rest_alarmsystems.cpp · deleteAlarmSystemDevice
export const removeDevice = defineEndpoint({
  method: "DELETE",
  path: "/alarmsystems/:id/device/:uniqueid",
  category,
  events,
  destructive: true,
  description: "Remove a device from an alarm system.",
  params: { id: alarmSystemId, uniqueid: deviceUniqueId },
  response: { type: "json", schema: z.object({ removed: z.string() }) },
});

const armModeResponse = z.object({
  config: z.object({
    armmode: z.enum(["disarmed", "armed_stay", "armed_night", "armed_away"]),
  }),
});

const armMode = (operation: string, description: string) =>
  defineEndpoint({
    method: "PUT",
    path: `/alarmsystems/:id/${operation}`,
    category,
    events,
    destructive: false,
    description,
    params: { id: alarmSystemId, code0 },
    response: { type: "json", schema: armModeResponse },
  });

// rest_alarmsystems.cpp · putAlarmSystemArmMode
export const disarm = armMode("disarm", "Disarm an alarm system.");
// rest_alarmsystems.cpp · putAlarmSystemArmMode
export const armStay = armMode("arm_stay", "Arm an alarm system in stay mode (at home).");
// rest_alarmsystems.cpp · putAlarmSystemArmMode
export const armNight = armMode("arm_night", "Arm an alarm system in night mode.");
// rest_alarmsystems.cpp · putAlarmSystemArmMode
export const armAway = armMode("arm_away", "Arm an alarm system in away mode (nobody home).");
