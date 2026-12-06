/**
 * Schedules: requests the gateway sends to itself at a given time.
 * Checked against `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { atLeastOneField, optional, required, resourceId } from "./params.js";
import {
  changesSchema,
  collectionOf,
  scheduleCommandSchema,
  scheduleSchema,
  scheduleTimeSchema,
} from "../schemas.js";

const category = "Schedules";

const scheduleId = resourceId("schedule", "The schedule's id.");

// rest_schedules.cpp · getAllSchedules
export const list = defineEndpoint({
  method: "GET",
  path: "/schedules",
  category,
  destructive: false,
  display: { columns: ["id", "name", "status", "localtime"] },
  description: "List the schedules, keyed by id.",
  params: {},
  response: { type: "json", schema: collectionOf(scheduleSchema) },
});

// rest_schedules.cpp · getScheduleAttributes
export const get = defineEndpoint({
  method: "GET",
  path: "/schedules/:id",
  category,
  destructive: false,
  description: "Get a schedule, with its command and time.",
  params: { id: scheduleId },
  response: { type: "json", schema: scheduleSchema },
});

const command: z.input<typeof scheduleCommandSchema> = {
  address: "/api/<key>/groups/1/action",
  method: "PUT",
  body: { on: true },
};

// The fields `createSchedule` and `setScheduleAttributes` share.
const fields = {
  name: optional(
    z.string().max(32),
    "The schedule's name. Defaults to `Schedule <id>`.",
    "Wake up",
  ),
  description: optional(z.string().max(64), "A description of the schedule."),
  time: optional(scheduleTimeSchema, "When the schedule runs, in UTC."),
  localtime: optional(
    scheduleTimeSchema,
    "When the schedule runs, in the gateway's time zone.",
    "W124/T07:00:00",
  ),
  status: optional(
    z.enum(["enabled", "disabled"]),
    "Whether the schedule runs. Defaults to `enabled`.",
  ),
  autodelete: optional(
    z.boolean(),
    "Delete a one-time schedule once it has run. Defaults to `true`.",
  ),
  activation: optional(
    z.enum(["start", "end"]),
    "`start` or `end`; stored for apps, the gateway does not use it. Defaults to `start`.",
  ),
};

// rest_schedules.cpp · createSchedule
export const create = defineEndpoint({
  method: "POST",
  path: "/schedules",
  category,
  destructive: false,
  description: "Create a schedule: a command and when to send it.",
  params: {
    ...fields,
    command: required(scheduleCommandSchema, "The request to send.", command),
  },
  refine: {
    check: (params) => params.time !== undefined || params.localtime !== undefined,
    message: "give `time` or `localtime`.",
  },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});

// rest_schedules.cpp · setScheduleAttributes
export const update = defineEndpoint({
  method: "PUT",
  path: "/schedules/:id",
  category,
  destructive: false,
  description: "Change a schedule's command, time or status.",
  params: {
    id: scheduleId,
    ...fields,
    command: optional(scheduleCommandSchema, "The request to send.", command),
  },
  refine: atLeastOneField,
  response: { type: "json", schema: changesSchema },
});

// rest_schedules.cpp · deleteSchedule
const remove = defineEndpoint({
  method: "DELETE",
  path: "/schedules/:id",
  category,
  destructive: true,
  description: "Delete a schedule.",
  params: { id: scheduleId },
  response: { type: "json", schema: z.string() },
});

export { remove as delete };
