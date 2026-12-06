/**
 * Resource links: named groups of resources (rules, sensors, scenes…) that an
 * app creates together, so it can find or delete them as one.
 * Checked against `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { atLeastOneField, optional, required, resourceId } from "./params.js";
import { changesSchema, collectionOf, resourcelinkSchema, resourcePathSchema } from "../schemas.js";

const category = "Resource links";

const resourcelinkId = resourceId("resourcelink", "The resource link's id.");

const classid = z.number().int();
const links = z.array(resourcePathSchema);

// rest_resourcelinks.cpp · getAllResourcelinks
export const list = defineEndpoint({
  method: "GET",
  path: "/resourcelinks",
  category,
  destructive: false,
  display: { columns: ["id", "name", "classid", "links"] },
  description: "List the resource links, keyed by id.",
  params: {},
  response: { type: "json", schema: collectionOf(resourcelinkSchema) },
});

// rest_resourcelinks.cpp · getResourcelinks
export const get = defineEndpoint({
  method: "GET",
  path: "/resourcelinks/:id",
  category,
  destructive: false,
  description: "Get a resource link, with the resources it groups.",
  params: { id: resourcelinkId },
  response: { type: "json", schema: resourcelinkSchema },
});

// rest_resourcelinks.cpp · createResourcelinks
export const create = defineEndpoint({
  method: "POST",
  path: "/resourcelinks",
  category,
  destructive: false,
  description: "Create a resource link grouping resources an app created together.",
  params: {
    name: required(z.string(), "The link's name.", "Living room switch"),
    description: optional(z.string(), "A description of the link."),
    classid: required(classid, "A number the app that owns the link chooses, to recognize it.", 1),
    links: required(links, "The paths of the linked resources.", ["/sensors/1", "/rules/1"]),
    recycle: optional(
      z.boolean(),
      "Let an app delete the link when it no longer needs it. Defaults to `false`.",
    ),
  },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_resourcelinks.cpp · updateResourcelinks
export const update = defineEndpoint({
  method: "PUT",
  path: "/resourcelinks/:id",
  category,
  destructive: false,
  description: "Rename a resource link or change the resources it groups.",
  params: {
    id: resourcelinkId,
    name: optional(z.string(), "The link's name."),
    description: optional(z.string(), "A description of the link."),
    classid: optional(classid, "A number the app that owns the link chooses, to recognize it."),
    links: optional(links, "The paths of the linked resources, replacing the current list.", [
      "/sensors/1",
    ]),
    recycle: optional(z.boolean(), "Let an app delete the link when it no longer needs it."),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_resourcelinks.cpp · deleteResourcelinks
const remove = defineEndpoint({
  method: "DELETE",
  path: "/resourcelinks/:id",
  category,
  destructive: true,
  description: "Delete a resource link; the linked resources stay.",
  params: { id: resourcelinkId },
  response: { type: "json", schema: z.string() },
});

export { remove as delete };
