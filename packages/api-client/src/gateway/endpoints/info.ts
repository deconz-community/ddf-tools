/**
 * Information the gateway provides for its settings. Checked against
 * `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";

// rest_info.cpp · getInfoTimezones
export const timezones = defineEndpoint({
  method: "GET",
  path: "/info/timezones",
  category: "Information",
  destructive: false,
  description: "List the time zones the gateway accepts for `config.update`'s `timezone`.",
  params: {},
  response: { type: "json", schema: z.array(z.string()) },
});
