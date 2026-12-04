/**
 * What the gateway can still hold.
 * Checked against `deconz-rest-plugin` at `c12ae71`.
 */
import { defineEndpoint } from "../../core/endpoint.js";
import { capabilitiesSchema } from "../schemas.js";

// rest_capabilities.cpp · getCapabilities
export const get = defineEndpoint({
  method: "GET",
  path: "/capabilities",
  category: "Capabilities",
  destructive: false,
  description:
    "Get the gateway's limits: how many lights, sensors, groups, scenes, rules… it can still hold, and its time zones.",
  params: {},
  response: { type: "json", schema: capabilitiesSchema },
});
