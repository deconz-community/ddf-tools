/**
 * Rules: the gateway's own automations, run when their conditions hold.
 * Checked against `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { atLeastOneField, optional, required, resourceId } from "./params.js";
import {
  changesSchema,
  collectionOf,
  ruleActionSchema,
  ruleConditionSchema,
  ruleSchema,
} from "../schemas.js";

const category = "Rules";

const ruleId = resourceId("rule", "The rule's id.");

// rest_rules.cpp · getAllRules
export const list = defineEndpoint({
  method: "GET",
  path: "/rules",
  category,
  destructive: false,
  display: { columns: ["id", "name", "status", "timestriggered"] },
  description: "List the rules, keyed by id.",
  params: {},
  response: { type: "json", schema: collectionOf(ruleSchema) },
});

// rest_rules.cpp · getRule
export const get = defineEndpoint({
  method: "GET",
  path: "/rules/:id",
  category,
  destructive: false,
  description: "Get a rule, with its conditions and actions.",
  params: { id: ruleId },
  response: { type: "json", schema: ruleSchema },
});

const name = z.string().min(1).max(64);
const conditions = z.array(ruleConditionSchema).min(1).max(8);
const actions = z.array(ruleActionSchema).min(1).max(8);
const periodic = z.number().int();
const status = z.enum(["enabled", "disabled"]);
const periodicHelp =
  "The least time between two runs, in milliseconds; 0 for no limit, negative to never run.";

const sampleConditions: z.input<typeof conditions> = [
  { address: "/sensors/1/state/buttonevent", operator: "eq", value: 1002 },
];
const sampleActions: z.input<typeof actions> = [
  { address: "/groups/1/action", method: "PUT", body: { toggle: true } },
];

// rest_rules.cpp · createRule
export const create = defineEndpoint({
  method: "POST",
  path: "/rules",
  category,
  destructive: false,
  description: "Create a rule: up to 8 conditions, all true, run up to 8 actions.",
  params: {
    name: required(name, "The rule's name.", "Switch toggles the living room"),
    conditions: required(conditions, "The conditions, all of which must hold.", sampleConditions),
    actions: required(actions, "The requests to send when the conditions hold.", sampleActions),
    periodic: optional(periodic, periodicHelp),
    status: optional(status, "Whether the rule runs. Defaults to `enabled`."),
  },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_rules.cpp · updateRule
export const update = defineEndpoint({
  method: "PUT",
  path: "/rules/:id",
  category,
  destructive: false,
  description: "Rename, enable or disable a rule, or replace its conditions or actions.",
  params: {
    id: ruleId,
    name: optional(name, "The rule's name."),
    conditions: optional(
      conditions,
      "The conditions, replacing the current ones.",
      sampleConditions,
    ),
    actions: optional(actions, "The actions, replacing the current ones.", sampleActions),
    periodic: optional(periodic, periodicHelp),
    status: optional(status, "Whether the rule runs. Leaving it out enables the rule."),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_rules.cpp · deleteRule
const remove = defineEndpoint({
  method: "DELETE",
  path: "/rules/:id",
  category,
  destructive: true,
  description: "Delete a rule.",
  params: { id: ruleId },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

export { remove as delete };
