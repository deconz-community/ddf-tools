/**
 * Groups of lights, commanded together. Their scenes are in the `scene`
 * module. Checked against `deconz-rest-plugin` at `c12ae71`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { atLeastOneField, optional, required, resourceId } from "./params.js";
import { changesSchema, collectionOf, groupSchema } from "../schemas.js";

const category = "Groups";
const events = "groups";

const groupId = resourceId("group", "The group's id.");

const ids = z.array(z.string());

// rest_groups.cpp · getAllGroups
export const list = defineEndpoint({
  method: "GET",
  path: "/groups",
  category,
  events,
  destructive: false,
  display: { columns: ["id", "name", "type", "lights"] },
  description: "List the groups, keyed by id.",
  params: {},
  response: { type: "json", schema: collectionOf(groupSchema) },
});

// rest_groups.cpp · getGroupAttributes
export const get = defineEndpoint({
  method: "GET",
  path: "/groups/:id",
  category,
  events,
  destructive: false,
  description: "Get a group, with its lights and scenes.",
  params: { id: groupId },
  response: { type: "json", schema: groupSchema },
});

// rest_groups.cpp · createGroup
export const create = defineEndpoint({
  method: "POST",
  path: "/groups",
  category,
  events,
  destructive: false,
  description: "Create a group; add its lights with `update`.",
  params: {
    name: required(z.string().min(1).max(32), "The group's name.", "Living room"),
    type: optional(z.string(), "The group type (`LightGroup`, `Room`, `Zone`…)."),
    class: optional(z.string(), "The room class of a `Room` (`Living room`, `Kitchen`…)."),
    uniqueid: optional(z.string(), "A unique id for the group."),
  },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_groups.cpp · setGroupAttributes
export const update = defineEndpoint({
  method: "PUT",
  path: "/groups/:id",
  category,
  events,
  destructive: false,
  description: "Rename a group or change its lights.",
  params: {
    id: groupId,
    name: optional(z.string().min(1).max(32), "The group's name.", "Living room"),
    class: optional(z.string(), "The room class of a `Room`."),
    lights: optional(ids, "The ids of the group's lights, replacing the current list.", ["1", "2"]),
    hidden: optional(z.boolean(), "Hide the group in Phoscon."),
    lightsequence: optional(ids, "The order of the lights, for effects."),
    multideviceids: optional(ids, "Further lights of a multi-device light."),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_groups.cpp · deleteGroup
const remove = defineEndpoint({
  method: "DELETE",
  path: "/groups/:id",
  category,
  events,
  destructive: true,
  description: "Delete a group and its scenes.",
  params: { id: groupId },
  response: { type: "json", schema: z.unknown() },
});

// rest_groups.cpp · setGroupState
export const setState = defineEndpoint({
  method: "PUT",
  path: "/groups/:id/action",
  category,
  events,
  destructive: false,
  description: "Change the state of every light in a group.",
  params: {
    id: groupId,
    on: optional(z.boolean(), "Turn the lights on or off.", true),
    toggle: optional(z.boolean(), "Toggle the lights."),
    bri: optional(z.number().int().min(0).max(255), "Brightness.", 128),
    bri_inc: optional(z.number().int().min(-254).max(254), "Change the brightness by this much."),
    hue: optional(z.number().int().min(0).max(65535), "Hue."),
    sat: optional(z.number().int().min(0).max(255), "Saturation."),
    ct: optional(z.number().int().min(0).max(65535), "Color temperature, in mired."),
    ct_inc: optional(
      z.number().int().min(-65534).max(65534),
      "Change the color temperature by this much.",
    ),
    xy: optional(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]), "CIE xy color."),
    alert: optional(z.enum(["none", "select", "lselect"]), "Flash the lights."),
    effect: optional(z.enum(["none", "colorloop"]), "A light effect."),
    colorloopspeed: optional(z.number().int().min(1).max(255), "Seconds per color loop cycle."),
    transitiontime: optional(
      z.number().int().min(0).max(65535),
      "Transition time, in tenths of a second.",
    ),
    ontime: optional(
      z.number().int().min(0).max(65535),
      "Tenths of a second before turning off again.",
    ),
    onoffcontrol: optional(z.boolean(), "Use on/off commands instead of level commands."),
    open: optional(z.boolean(), "Open (true) or close (false) the window coverings."),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

export { remove as delete };
