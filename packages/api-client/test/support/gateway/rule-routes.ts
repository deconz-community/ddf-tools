/**
 * Route-specific behaviour of the fake plugin for the `rule`, `schedule` and
 * `resourcelink` modules, checked against `lib/deconz-rest-plugin` at
 * `c12ae714`. Reads are the fake plugin's built-in behaviour.
 */
import { deconzError, ERR, type FakePlugin, type FakeRoute } from "./fake-plugin.ts";
import { isObject, nextId, notAvailable, readJson, success } from "./routes.ts";

const ERR_MISSING_PARAMETER = 5;
const ERR_INVALID_VALUE = 7;
const ERR_TOO_MANY_ITEMS = 11;
const ERR_CONDITION_ERROR = 607;
const ERR_ACTION_ERROR = 608;

type Item = Record<string, unknown>;
type ErrorEntry = ReturnType<typeof deconzError>;

const badRequest = (plugin: FakePlugin, errors: ErrorEntry[]) => plugin.json(errors, 400);

/** The body as an object, or the plugin's "invalid JSON" answer. */
async function bodyOf(request: Request, plugin: FakePlugin, address: string) {
  const body = await readJson(request);
  if (isObject(body)) return { body };
  return {
    refused: badRequest(plugin, [
      deconzError(ERR.INVALID_JSON, address, "body contains invalid JSON"),
    ]),
  };
}

// The resources an action may target (`rest_rules.cpp · checkActions`).
const ACTION_RESOURCES = [
  "groups",
  "lights",
  "schedules",
  "scenes",
  "sensors",
  "rules",
  "alarmsystems",
];

/** `checkActions`: a known resource or a webhook, and a supported method. */
function checkActions(actions: unknown[]): ErrorEntry | undefined {
  for (const action of actions) {
    const { address, method } = isObject(action) ? action : {};
    const path = typeof address === "string" ? address : "";
    const segments = path.split("/").filter(Boolean);
    const known = path.startsWith("http") || ACTION_RESOURCES.includes(segments[0] ?? "");
    if (segments.length < 2 || !known) {
      return deconzError(
        ERR_ACTION_ERROR,
        path,
        "Rule actions contain errors or an action on a unsupported resource",
      );
    }
    if (!["PUT", "POST", "DELETE", "GET"].includes(String(method))) {
      return deconzError(
        ERR_INVALID_VALUE,
        "rules/method",
        `invalid value, ${String(method)}, for parameter, method`,
      );
    }
  }
  return undefined;
}

/** `checkConditions`: each condition must point to an existing resource item. */
function checkConditions(plugin: FakePlugin, conditions: unknown[]): ErrorEntry | undefined {
  for (const condition of conditions) {
    const address =
      isObject(condition) && typeof condition.address === "string" ? condition.address : "";
    if (!address.startsWith("/") || plugin.get(address) === undefined) {
      return deconzError(ERR_CONDITION_ERROR, address, "Condition error");
    }
  }
  return undefined;
}

/** The count checks of `createRule` and `updateRule` on `conditions` and `actions`. */
function checkLists(body: Item, required: boolean): ErrorEntry[] {
  const errors: ErrorEntry[] = [];
  for (const key of ["conditions", "actions"]) {
    if (!required && !(key in body)) continue;
    const list = Array.isArray(body[key]) ? body[key] : [];
    if (list.length < 1) {
      errors.push(
        deconzError(ERR_MISSING_PARAMETER, `/rules/${key}`, "invalid/missing parameters in body"),
      );
    }
    if (list.length > 8) {
      errors.push(deconzError(ERR_TOO_MANY_ITEMS, `/rules/${key}`, "too many items in list"));
    }
  }
  if ("status" in body && body.status !== "enabled" && body.status !== "disabled") {
    errors.push(
      deconzError(
        ERR_INVALID_VALUE,
        "/rules/status",
        `invalid value, ${String(body.status)}, for parameter, status`,
      ),
    );
  }
  return errors;
}

const RULE_KEYS = ["name", "status", "actions", "conditions", "periodic"];

function ruleRoutes(): FakeRoute[] {
  return [
    {
      method: "POST",
      path: "/rules",
      async handle({ request, plugin }) {
        const { body, refused } = await bodyOf(request, plugin, "/rules");
        if (!body) return refused;
        const errors = checkLists(body, true);
        if (!("name" in body)) {
          errors.unshift(
            deconzError(ERR_MISSING_PARAMETER, "/rules/name", "invalid/missing parameters in body"),
          );
        }
        if (errors.length > 0) return badRequest(plugin, errors);
        const failed =
          checkActions(body.actions as unknown[]) ??
          checkConditions(plugin, body.conditions as unknown[]);
        if (failed) return badRequest(plugin, [failed]);

        const rules = plugin.get("/rules") as Record<string, Item>;
        const id = nextId(rules);
        rules[id] = {
          name: body.name,
          owner: new URL(request.url).pathname.split("/")[2],
          created: "2026-01-01T00:00:00",
          lasttriggered: "none",
          timestriggered: 0,
          status: body.status ?? "enabled",
          periodic: body.periodic ?? 0,
          etag: "0".repeat(32),
          conditions: (body.conditions as Item[]).map(({ value, ...condition }) => ({
            ...condition,
            // `RuleCondition` keeps the value as sent; `ruleToMap` returns it as a string.
            ...(value === undefined ? {} : { value: JSON.stringify(value).replace(/^"|"$/g, "") }),
          })),
          actions: body.actions,
        };
        return plugin.json([success({ id })]);
      },
    },
    {
      method: "PUT",
      path: "/rules/:id",
      async handle({ request, params, plugin }) {
        const rule = (plugin.get("/rules") as Record<string, Item>)[params.id!];
        if (!isObject(rule)) return notAvailable(plugin, `/rules/${params.id}`);
        const { body, refused } = await bodyOf(request, plugin, "/rules");
        if (!body) return refused;
        const unknown = Object.keys(body).find((key) => !RULE_KEYS.includes(key));
        if (unknown) {
          return badRequest(plugin, [
            deconzError(
              ERR.PARAMETER_NOT_AVAILABLE,
              `/rules/${params.id}/${unknown}`,
              `parameter, ${unknown}, not available`,
            ),
          ]);
        }
        const errors = checkLists(body, false);
        if (errors.length > 0) return badRequest(plugin, errors);

        // `updateRule` answers for every field but `periodic`, in this order.
        const list: unknown[] = [];
        for (const key of ["name", "status", "periodic", "actions", "conditions"]) {
          if (!(key in body)) continue;
          if (key === "actions" || key === "conditions") {
            const failed =
              key === "actions"
                ? checkActions(body.actions as unknown[])
                : checkConditions(plugin, body.conditions as unknown[]);
            if (failed) return badRequest(plugin, [...list, failed] as ErrorEntry[]);
          }
          rule[key] = body[key];
          if (key !== "periodic") list.push(success({ [`/rules/${params.id}/${key}`]: body[key] }));
        }
        if (!("status" in body)) rule.status = "enabled";
        return plugin.json(list);
      },
    },
    {
      method: "DELETE",
      path: "/rules/:id",
      handle({ params, plugin }) {
        const rules = plugin.get("/rules") as Record<string, Item>;
        if (!isObject(rules[params.id!])) return notAvailable(plugin, `/rules/${params.id}`);
        delete rules[params.id!];
        return plugin.json([success({ id: params.id })]);
      },
    },
  ];
}

const isCommand = (value: unknown) =>
  isObject(value) && "address" in value && "method" in value && "body" in value;

// The keys `setScheduleAttributes` checks, in its order, with their test.
const SCHEDULE_KEYS: Array<[string, (value: unknown) => boolean]> = [
  ["name", (value) => typeof value === "string" && value.length <= 32],
  ["description", (value) => typeof value === "string" && value.length <= 64],
  ["status", (value) => value === "enabled" || value === "disabled"],
  ["activation", (value) => value === "start" || value === "end"],
  ["command", isCommand],
  ["autodelete", (value) => typeof value === "boolean"],
  ["localtime", (value) => typeof value === "string"],
  ["time", (value) => typeof value === "string"],
];

function scheduleRoutes(): FakeRoute[] {
  return [
    {
      method: "POST",
      path: "/schedules",
      async handle({ request, plugin }) {
        const { body, refused } = await bodyOf(request, plugin, "/schedules");
        if (!body) return refused;
        if (!("command" in body && ("time" in body || "localtime" in body))) {
          return badRequest(plugin, [
            deconzError(ERR_MISSING_PARAMETER, "/schedules", "missing parameters in body"),
          ]);
        }
        if (!isCommand(body.command)) {
          return badRequest(plugin, [
            deconzError(
              ERR_INVALID_VALUE,
              "/schedules",
              `invalid value, ${String(body.command)}, for parameter command`,
            ),
          ]);
        }
        const schedules = plugin.get("/schedules") as Record<string, Item>;
        const id = nextId(schedules);
        schedules[id] = {
          name: body.name ?? `Schedule ${id}`,
          description: body.description ?? "",
          command: body.command,
          time: body.time ?? body.localtime,
          ...("localtime" in body ? { localtime: body.localtime } : {}),
          created: "2026-01-01T00:00:00",
          status: body.status ?? "enabled",
          activation: body.activation ?? "start",
          autodelete: body.autodelete ?? true,
          etag: "0".repeat(32),
        };
        return plugin.json([success({ id })]);
      },
    },
    {
      method: "PUT",
      path: "/schedules/:id",
      async handle({ request, params, plugin }) {
        const schedule = (plugin.get("/schedules") as Record<string, Item>)[params.id!];
        if (!isObject(schedule)) return notAvailable(plugin, `/schedules/${params.id}`);
        const { body, refused } = await bodyOf(request, plugin, `/schedules/${params.id}`);
        if (!body) return refused;
        const list: unknown[] = [];
        for (const [key, valid] of SCHEDULE_KEYS) {
          if (!(key in body)) continue;
          if (!valid(body[key])) {
            return badRequest(plugin, [
              deconzError(
                ERR_INVALID_VALUE,
                `/schedules/${params.id}`,
                `invalid value, ${String(body[key])}, for parameter ${key}`,
              ),
            ]);
          }
          schedule[key] = body[key];
          list.push(success({ [`/schedules/${params.id}/${key}`]: body[key] }));
        }
        return plugin.json(list);
      },
    },
    {
      method: "DELETE",
      path: "/schedules/:id",
      handle({ params, plugin }) {
        const schedules = plugin.get("/schedules") as Record<string, Item>;
        if (!isObject(schedules[params.id!])) {
          return notAvailable(plugin, `/schedules/${params.id}`);
        }
        delete schedules[params.id!];
        return plugin.json([success(`/schedules/${params.id} deleted.`)]);
      },
    },
  ];
}

// The keys `createResourcelinks` and `updateResourcelinks` accept, with their JSON type.
const RESOURCELINK_KEYS: Record<string, (value: unknown) => boolean> = {
  name: (value) => typeof value === "string",
  description: (value) => typeof value === "string",
  classid: (value) => typeof value === "number",
  links: Array.isArray,
  recycle: (value) => typeof value === "boolean",
};

/** The checks both routes run: known keys of the right type. */
function checkResourcelink(body: Item, keys: Record<string, (value: unknown) => boolean>) {
  const errors: ErrorEntry[] = [];
  for (const [key, value] of Object.entries(body)) {
    if (!(key in keys)) {
      errors.push(
        deconzError(
          ERR.PARAMETER_NOT_AVAILABLE,
          `/resourcelinks/${key}`,
          `parameter, ${key}, not available`,
        ),
      );
    } else if (!keys[key]!(value)) {
      errors.push(
        deconzError(
          ERR_INVALID_VALUE,
          `/resourcelinks/${key}`,
          `invalid value, ${String(value)}, for parameter, ${key}`,
        ),
      );
    }
  }
  return errors;
}

function resourcelinkRoutes(): FakeRoute[] {
  return [
    {
      method: "POST",
      path: "/resourcelinks",
      async handle({ request, plugin }) {
        const { body, refused } = await bodyOf(request, plugin, "/resourcelinks");
        if (!body) return refused;
        const missing = ["name", "classid", "links"].filter((key) => !(key in body));
        if (missing.length > 0) {
          return badRequest(
            plugin,
            missing.map((key) =>
              deconzError(
                ERR_MISSING_PARAMETER,
                `/resourcelinks/${key}`,
                "invalid/missing parameters in body",
              ),
            ),
          );
        }
        // `type` is accepted on creation only, then overwritten.
        const errors = checkResourcelink(body, {
          ...RESOURCELINK_KEYS,
          type: (value) => typeof value === "string",
        });
        if (errors.length > 0) return badRequest(plugin, errors);
        const resourcelinks = plugin.get("/resourcelinks") as Record<string, Item>;
        const id = nextId(resourcelinks);
        resourcelinks[id] = {
          description: "",
          recycle: false,
          ...body,
          type: "Link",
          owner: new URL(request.url).pathname.split("/")[2],
        };
        return plugin.json([success({ id })]);
      },
    },
    {
      method: "PUT",
      path: "/resourcelinks/:id",
      async handle({ request, params, plugin }) {
        const link = (plugin.get("/resourcelinks") as Record<string, Item>)[params.id!];
        if (!isObject(link)) return notAvailable(plugin, `/resourcelinks/${params.id}`);
        const { body, refused } = await bodyOf(request, plugin, "/resourcelinks");
        if (!body) return refused;
        const errors = checkResourcelink(body, RESOURCELINK_KEYS);
        if (errors.length > 0) return badRequest(plugin, errors);
        Object.assign(link, body);
        return plugin.json(
          Object.entries(body).map(([key, value]) =>
            success({ [`/resourcelinks/${params.id}/${key}`]: value }),
          ),
        );
      },
    },
    {
      method: "DELETE",
      path: "/resourcelinks/:id",
      handle({ params, plugin }) {
        const resourcelinks = plugin.get("/resourcelinks") as Record<string, Item>;
        if (!isObject(resourcelinks[params.id!])) {
          return notAvailable(plugin, `/resourcelinks/${params.id}`);
        }
        delete resourcelinks[params.id!];
        return plugin.json([success(`/resourcelinks/${params.id} deleted.`)]);
      },
    },
  ];
}

/** The authenticated routes of the `rule`, `schedule` and `resourcelink` modules. */
export function automationRoutes(): FakeRoute[] {
  return [...ruleRoutes(), ...scheduleRoutes(), ...resourcelinkRoutes()];
}
