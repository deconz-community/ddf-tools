/**
 * Scenes: light states saved in a group, recalled together. A scene id is only
 * unique within its group. Checked against `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { atLeastOneFieldBesides, optional, required, resourceId } from "./params.js";
import { changesSchema, collectionOf, sceneSchema, sceneSummarySchema } from "../schemas.js";

const category = "Scenes";
const events = "scenes";

const groupId = resourceId("group", "The id of the scene's group.");
const sceneId = resourceId("scene", "The scene's id, within its group.");
const lightId = resourceId("light", "The light's id.");

// rest_groups.cpp · getAllScenes
export const list = defineEndpoint({
  method: "GET",
  path: "/groups/:gid/scenes",
  category,
  events,
  destructive: false,
  display: { columns: ["id", "name", "lights", "transitiontime"] },
  description: "List the scenes of a group, keyed by id.",
  params: { gid: groupId },
  response: { type: "json", schema: collectionOf(sceneSummarySchema) },
});

// rest_groups.cpp · getSceneAttributes
export const get = defineEndpoint({
  method: "GET",
  path: "/groups/:gid/scenes/:sid",
  category,
  events,
  destructive: false,
  description: "Get a scene, with the state it saves for each light.",
  params: { gid: groupId, sid: sceneId },
  response: { type: "json", schema: sceneSchema },
});

// rest_groups.cpp · createScene
export const create = defineEndpoint({
  method: "POST",
  path: "/groups/:gid/scenes",
  category,
  events,
  destructive: false,
  description: "Create a scene from the current state of the group's lights.",
  params: {
    gid: groupId,
    name: required(
      z.string().trim().min(1).max(32),
      "The scene's name, unique in the group.",
      "Evening",
    ),
    id: optional(
      z.number().int().min(0).max(255),
      "The scene's id (0–255); the first free one by default.",
    ),
  },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_groups.cpp · setSceneAttributes
export const update = defineEndpoint({
  method: "PUT",
  path: "/groups/:gid/scenes/:sid",
  category,
  events,
  destructive: false,
  description: "Rename a scene; change its light states with `setLightState`.",
  params: {
    gid: groupId,
    sid: sceneId,
    name: required(z.string().trim().min(1).max(32), "The scene's name.", "Evening"),
  },
  response: { type: "json", schema: changesSchema },
});

// rest_groups.cpp · deleteScene
const remove = defineEndpoint({
  method: "DELETE",
  path: "/groups/:gid/scenes/:sid",
  category,
  events,
  destructive: true,
  description: "Delete a scene, from the gateway and from its lights.",
  params: { gid: groupId, sid: sceneId },
  response: { type: "json", schema: z.unknown() },
});

// rest_groups.cpp · storeScene
export const store = defineEndpoint({
  method: "PUT",
  path: "/groups/:gid/scenes/:sid/store",
  category,
  events,
  destructive: false,
  description:
    "Save the current state of the group's lights in the scene, replacing the saved one.",
  params: {
    gid: groupId,
    sid: sceneId,
    // The plugin refuses an empty body: this field makes the client always send `{}` at least.
    transitiontime: optional(
      z.number().int().min(0).max(65534),
      "Transition time of the scene, in tenths of a second (10 by default).",
      10,
    ),
  },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_groups.cpp · recallScene
export const recall = defineEndpoint({
  method: "PUT",
  path: "/groups/:gid/scenes/:sid/recall",
  category,
  events,
  destructive: false,
  description:
    "Recall a scene: its lights take their saved state. `sid` may also be `next` or `prev`, to step through the group's scenes.",
  params: { gid: groupId, sid: sceneId },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_groups.cpp · modifyScene
export const setLightState = defineEndpoint({
  method: "PUT",
  path: "/groups/:gid/scenes/:sid/lights/:lid/state",
  category,
  events,
  destructive: false,
  description:
    "Change the state a scene saves for one of its lights. `xy` takes precedence over `ct`.",
  params: {
    gid: groupId,
    sid: sceneId,
    lid: lightId,
    on: optional(z.boolean(), "Whether the light is on.", true),
    bri: optional(z.number().int().min(0).max(255), "Brightness.", 128),
    ct: optional(z.number().int().min(0).max(999), "Color temperature, in mired."),
    xy: optional(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]), "CIE xy color."),
    transitiontime: optional(
      z.number().int().min(0).max(65534),
      "Transition time, in tenths of a second.",
    ),
  },
  refine: atLeastOneFieldBesides("gid", "sid", "lid"),
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

export { remove as delete };
