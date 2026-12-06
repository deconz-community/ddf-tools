/**
 * Lights: every device the gateway drives as a light (bulbs, plugs, covers,
 * sirens…). Checked against `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { atLeastOneField, historyQuery, optional, resourceId } from "./params.js";
import { changesSchema, collectionOf, historySchema, lightSchema } from "../schemas.js";

const category = "Lights";
const events = "lights";
const columns = ["id", "name", "type", "manufacturername", "modelid"];

const lightId = resourceId("light", "The light's id.");

const xy = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);

// rest_lights.cpp · getAllLights
export const list = defineEndpoint({
  method: "GET",
  path: "/lights",
  category,
  events,
  destructive: false,
  display: { columns },
  description: "List the lights, keyed by id.",
  params: {},
  response: { type: "json", schema: collectionOf(lightSchema) },
});

// rest_lights.cpp · getLightState
export const get = defineEndpoint({
  method: "GET",
  path: "/lights/:id",
  category,
  events,
  destructive: false,
  description: "Get a light.",
  params: { id: lightId },
  response: { type: "json", schema: lightSchema },
});

// rest_lights.cpp · setLightAttributes
export const update = defineEndpoint({
  method: "PUT",
  path: "/lights/:id",
  category,
  events,
  destructive: false,
  description: "Rename a light or change its attributes.",
  params: {
    id: lightId,
    name: optional(z.string().min(1).max(32), "The light's name.", "Ceiling"),
    powerup: optional(
      z.number().int().min(0),
      "What the light does when power comes back (bitmap).",
    ),
    reverse: optional(z.boolean(), "Reverse the direction of a window covering."),
    calibration: optional(
      z.boolean(),
      "Start (true) or stop (false) a window covering calibration.",
    ),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_lights.cpp · deleteLight
const remove = defineEndpoint({
  method: "DELETE",
  path: "/lights/:id",
  category,
  events,
  destructive: true,
  description:
    "Delete a light. With `reset`, the device also leaves the network and resets to factory settings.",
  params: {
    id: lightId,
    reset: optional(z.boolean(), "Also make the device leave the network and reset.", false),
  },
  response: { type: "json", schema: z.unknown() },
});

// rest_lights.cpp · setLightState
export const setState = defineEndpoint({
  method: "PUT",
  path: "/lights/:id/state",
  category,
  events,
  destructive: false,
  description:
    "Change a light's state: on/off, brightness, color, effects, or the position of a window covering. Which fields apply depends on the device.",
  params: {
    id: lightId,
    on: optional(z.boolean(), "Turn the light on or off.", true),
    bri: optional(z.number().int().min(0).max(255), "Brightness.", 128),
    bri_inc: optional(z.number().int().min(-254).max(254), "Change the brightness by this much."),
    hue: optional(z.number().int().min(0).max(65535), "Hue."),
    sat: optional(z.number().int().min(0).max(255), "Saturation."),
    ct: optional(z.number().int().min(0).max(65535), "Color temperature, in mired.", 366),
    ct_inc: optional(
      z.number().int().min(-65534).max(65534),
      "Change the color temperature by this much.",
    ),
    xy: optional(xy, "CIE xy color."),
    alert: optional(
      z.enum([
        "none",
        "select",
        "lselect",
        "blink",
        "breathe",
        "okay",
        "channelchange",
        "finish",
        "stop",
      ]),
      "Flash the light.",
    ),
    effect: optional(z.string(), "A light effect (`none`, `colorloop`, or a device-specific one)."),
    colorloopspeed: optional(z.number().int().min(1).max(255), "Seconds per color loop cycle."),
    transitiontime: optional(
      z.number().int().min(0).max(65535),
      "Transition time, in tenths of a second.",
    ),
    ontime: optional(
      z.number().int().min(0).max(65535),
      "Seconds before turning off again (sirens…).",
    ),
    speed: optional(z.number().int().min(0).max(6), "Fan speed."),
    open: optional(z.boolean(), "Open (true) or close (false) a window covering."),
    stop: optional(z.boolean(), "Stop a moving window covering."),
    lift: optional(
      z.union([z.number().int().min(0).max(100), z.literal("stop")]),
      "Window covering position, in percent closed.",
    ),
    lift_inc: optional(z.number().int(), "Change the window covering position (0 stops it)."),
    tilt: optional(z.number().int().min(0).max(100), "Window covering tilt, in percent."),
    gradient: optional(
      z.record(z.string(), z.unknown()),
      "Gradient settings of a Hue gradient light.",
    ),
    music_sync: optional(z.boolean(), "Music synchronisation of a light strip."),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_lights.cpp · setLightConfig
export const setConfig = defineEndpoint({
  method: "PUT",
  path: "/lights/:id/config",
  category,
  events,
  destructive: false,
  description: "Change a light's configuration (startup values, limits, lock…).",
  params: {
    id: lightId,
    bri: optional(
      z.record(z.string(), z.unknown()),
      "Brightness settings: `startup`, `on_level`, `execute_if_off`, `couple_ct`, `onoff_transitiontime`.",
    ),
    color: optional(
      z.record(z.string(), z.unknown()),
      "Color settings: `ct` (`startup`), `xy` (`startup`), `execute_if_off`, `gradient` (`reversed`, `pixel_count`).",
    ),
    on: optional(z.record(z.string(), z.unknown()), "On/off settings: `startup`."),
    locked: optional(z.boolean(), "Lock the device's physical controls."),
    groups: optional(z.array(z.string()), "Groups the device's switch controls."),
    speed: optional(z.number().int(), "Default fan speed."),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_lights.cpp · searchNewLights
export const search = defineEndpoint({
  method: "POST",
  path: "/lights",
  category,
  events,
  destructive: false,
  description: "Open the network to find new lights; read them with `getNew`.",
  params: {},
  response: { type: "json", schema: changesSchema },
});

// rest_lights.cpp · getNewLights
export const getNew = defineEndpoint({
  method: "GET",
  path: "/lights/new",
  category,
  events,
  destructive: false,
  description: "Get the lights found by the last search, and when it ran (`lastscan`).",
  params: {},
  response: {
    type: "json",
    schema: z.looseObject({ lastscan: z.string() }),
  },
});

// rest_lights.cpp · getLightData
export const data = defineEndpoint({
  method: "GET",
  path: "/lights/:id/data",
  category,
  events,
  destructive: false,
  description: "Get the recorded history of a light's state, oldest first.",
  params: {
    id: lightId,
    ...historyQuery,
  },
  response: { type: "json", schema: historySchema },
});

// rest_lights.cpp · removeAllScenes
export const removeFromScenes = defineEndpoint({
  method: "DELETE",
  path: "/lights/:id/scenes",
  category,
  events,
  destructive: true,
  description: "Remove a light from every scene of its groups; it stays in the groups.",
  params: { id: lightId },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_lights.cpp · removeAllGroups
export const removeFromGroups = defineEndpoint({
  method: "DELETE",
  path: "/lights/:id/groups",
  category,
  events,
  destructive: true,
  description: "Remove a light from every group, and from their scenes.",
  params: { id: lightId },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

export { remove as delete };
