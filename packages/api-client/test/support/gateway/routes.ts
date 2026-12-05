/**
 * Route-specific behaviour of the fake plugin for the `config`, `light`,
 * `sensor` and `group` modules: the answers of the plugin's `POST`, `DELETE`
 * and action handlers, checked against `lib/deconz-rest-plugin` at `c12ae714`.
 * Reads and plain writes are the fake plugin's built-in behaviour.
 */
import { createHmac, randomBytes } from "node:crypto";
import {
  deconzError,
  ERR,
  type FakePlugin,
  type FakeRoute,
  type RouteContext,
} from "./fake-plugin.ts";

const ERR_MISSING_PARAMETER = 5;
const ERR_LINK_BUTTON_NOT_PRESSED = 101;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON body; reads a clone, so that a route falling through leaves it to the next one. */
export async function readJson(request: Request): Promise<unknown> {
  const text = await request.clone().text();
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const success = (value: unknown) => ({ success: value });

export function notAvailable(plugin: FakePlugin, resource: string) {
  return plugin.json(
    [deconzError(ERR.RESOURCE_NOT_AVAILABLE, resource, `resource, ${resource}, not available`)],
    404,
  );
}

/** `deleteLight`, `deleteSensor`, `deleteGroup`: removes the item and emits `deleted`. */
function deleteRoute(collection: "lights" | "sensors" | "groups"): FakeRoute {
  return {
    method: "DELETE",
    path: `/${collection}/:id`,
    async handle({ request, params, plugin }) {
      const items = plugin.get(`/${collection}`) as Record<string, unknown>;
      const item = items[params.id!];
      if (!isObject(item)) return notAvailable(plugin, `/${collection}/${params.id}`);
      const body = await readJson(request);
      const list: unknown[] = [];
      if (collection !== "groups" && isObject(body) && "reset" in body) {
        list.push(success({ [`/${collection}/${params.id}/reset`]: body.reset }));
      }
      list.push(success({ id: params.id }));
      delete items[params.id!];
      plugin.emit({
        t: "event",
        e: "deleted",
        r: collection,
        id: params.id,
        ...(typeof item.uniqueid === "string" ? { uniqueid: item.uniqueid } : {}),
      });
      return plugin.json(list);
    },
  };
}

/** `searchNewLights`, `searchNewSensors`. */
function searchRoute(collection: "lights" | "sensors"): FakeRoute {
  return {
    method: "POST",
    path: `/${collection}`,
    async handle({ request, plugin }) {
      const body = await readJson(request);
      if (isObject(body) && Object.keys(body).length > 0) return undefined; // createSensor
      return plugin.json([
        success({
          [`/${collection}`]: "Searching for new devices",
          [`/${collection}/duration`]: 60,
        }),
      ]);
    },
  };
}

export function nextId(items: Record<string, unknown>) {
  return String(Math.max(0, ...Object.keys(items).map(Number).filter(Number.isFinite)) + 1);
}

/** `createSensor` (CLIP sensors) and `createGroup`. */
function createRoute(collection: "sensors" | "groups", required: string[]): FakeRoute {
  return {
    method: "POST",
    path: `/${collection}`,
    async handle({ request, plugin }) {
      const body = await readJson(request);
      if (!isObject(body)) {
        return plugin.json(
          [deconzError(ERR.INVALID_JSON, `/${collection}`, "body contains invalid JSON")],
          400,
        );
      }
      if (required.some((key) => !(key in body))) {
        return plugin.json(
          [
            deconzError(
              ERR_MISSING_PARAMETER,
              `/${collection}`,
              "invalid/missing parameters in body",
            ),
          ],
          400,
        );
      }
      const items = plugin.get(`/${collection}`) as Record<string, unknown>;
      const id = nextId(items);
      items[id] =
        collection === "groups"
          ? { name: body.name, type: body.type ?? "LightGroup", lights: [], action: {}, state: {} }
          : {
              ...body,
              state: body.state ?? {},
              config: body.config ?? { on: true, reachable: true },
            };
      plugin.emit({
        t: "event",
        e: "added",
        r: collection,
        id,
        [collection.slice(0, -1)]: items[id],
      });
      return plugin.json([success({ id })]);
    },
  };
}

/** A `POST /config/<name>` action answering `{ "/config/<name>": value }`. */
function configAction(
  name: string,
  value: unknown = true,
  extra: Record<string, unknown> = {},
): FakeRoute {
  return {
    method: "POST",
    path: `/config/${name}`,
    handle: ({ plugin }) => plugin.json([success({ [`/config/${name}`]: value, ...extra })]),
  };
}

/** Echoes every field of the body as `{ "<prefix>/<field>": value }`. */
function echoRoute(
  method: string,
  path: string,
  prefix: (context: RouteContext) => string,
): FakeRoute {
  return {
    method,
    path,
    async handle(context) {
      const body = await readJson(context.request);
      if (!isObject(body)) {
        return context.plugin.json(
          [deconzError(ERR.INVALID_JSON, prefix(context), "body contains invalid JSON")],
          400,
        );
      }
      return context.plugin.json(
        Object.entries(body).map(([key, value]) =>
          success({ [`${prefix(context)}/${key}`]: value }),
        ),
      );
    },
  };
}

/** The authenticated routes of the `config`, `light`, `sensor` and `group` modules. */
export function gatewayRoutes(): FakeRoute[] {
  return [
    searchRoute("lights"),
    searchRoute("sensors"),
    createRoute("sensors", [
      "name",
      "type",
      "modelid",
      "manufacturername",
      "swversion",
      "uniqueid",
    ]),
    createRoute("groups", ["name"]),
    deleteRoute("lights"),
    deleteRoute("sensors"),
    deleteRoute("groups"),
    {
      method: "POST",
      path: "/sensors/:id/config/schedule/:weekdays",
      async handle({ request, params, plugin }) {
        const transitions = await readJson(request);
        return plugin.json([success({ [`/config/schedule/${params.weekdays}`]: transitions })]);
      },
    },
    {
      method: "DELETE",
      path: "/sensors/:id/config/schedule/:weekdays",
      handle: ({ params, plugin }) =>
        plugin.json([success(`/sensors/${params.id}/config/schedule/${params.weekdays} deleted.`)]),
    },
    // `updateSoftware` adds `swupdate2/state` on ARM gateways.
    configAction("update", "2.28.1", { "/config/swupdate2/state": "transferring" }),
    configAction("updatefirmware"),
    configAction("export", "success"),
    configAction("import", "success"),
    configAction("reset", "success"),
    configAction("restart"),
    configAction("restartapp"),
    configAction("shutdown"),
    {
      method: "POST",
      path: "/config/wifiscan",
      handle: ({ plugin }) => plugin.json({ cells: [{ ssid: "network-1", signal: -60 }] }),
    },
    {
      method: "PUT",
      path: "/config/password",
      async handle({ request, plugin }) {
        const body = await readJson(request);
        if (!isObject(body) || !body.username || !body.oldhash || !body.newhash) {
          return plugin.json(
            [deconzError(ERR.INVALID_JSON, "/config/password", "body contains invalid JSON")],
            400,
          );
        }
        return plugin.json([success({ "/config/password": "changed" })]);
      },
    },
    echoRoute("PUT", "/config/wifi", () => "/config/wifi"),
    {
      method: "PUT",
      path: "/config/wifi/restore",
      handle: ({ plugin }) =>
        plugin.json([success({ "/config/wifi/restore": "original configuration restored" })]),
    },
    {
      method: "PUT",
      path: "/config/zigbee/:id",
      handle: ({ params, plugin }) =>
        plugin.json([success({ [`/config/zigbee/${params.id}`]: "restored" })]),
    },
    {
      method: "PUT",
      path: "/config/homebridge/reset",
      handle: ({ plugin }) => plugin.json([success({ "/config/homebridge/reset": true })]),
    },
    {
      method: "DELETE",
      path: "/config/whitelist/:key",
      handle({ params, plugin }) {
        const whitelist = (plugin.get("/config") as { whitelist: Record<string, unknown> })
          .whitelist;
        if (!(params.key! in whitelist)) return plugin.json([]);
        delete whitelist[params.key!];
        plugin.removeApiKey(params.key!);
        return plugin.json([success(`/config/whitelist/${params.key} deleted.`)]);
      },
    },
  ];
}

export interface KeyRoutesOptions {
  /** The admin password `Authorization: Basic` must carry (user `delight`). */
  password?: string;
  /** The install code the challenge response must be keyed with. */
  installCode?: string;
}

/**
 * `createUser`, `getChallenge` and `deletePassword`, served without an API key
 * (`publicRoutes`). The gateway starts locked.
 */
export function apiKeyRoutes(options: KeyRoutesOptions = {}) {
  let unlocked = false;
  let challenge: string | undefined;
  let created = 0;

  function allowed(request: Request, body: Record<string, unknown>, plugin: FakePlugin) {
    if (unlocked) return undefined;
    const [scheme, credentials] = (request.headers.get("Authorization") ?? "").split(" ");
    if (
      scheme === "Basic" &&
      options.password !== undefined &&
      credentials === btoa(`delight:${options.password}`)
    ) {
      return undefined;
    }
    if ("hmac-sha256" in body && options.installCode !== undefined) {
      if (challenge === undefined) {
        return plugin.json(
          [deconzError(ERR.UNAUTHORIZED_USER, "/api/challenge", "no active challange")],
          403,
        );
      }
      const expected = createHmac("sha256", options.installCode.toLowerCase())
        .update(challenge)
        .digest("hex");
      if (body["hmac-sha256"] === expected) return undefined;
      return plugin.json(
        [deconzError(ERR.UNAUTHORIZED_USER, "/api/challenge", "invalid challange response")],
        403,
      );
    }
    return plugin.json(
      [deconzError(ERR_LINK_BUTTON_NOT_PRESSED, "/", "link button not pressed")],
      403,
    );
  }

  const routes: FakeRoute[] = [
    {
      method: "POST",
      path: "/api",
      async handle({ request, plugin }) {
        const body = await readJson(request);
        const refused = allowed(request, isObject(body) ? body : {}, plugin);
        if (refused) return refused;
        if (!isObject(body) || Object.keys(body).length === 0) {
          return plugin.json(
            [deconzError(ERR.INVALID_JSON, "/", "body contains invalid JSON")],
            400,
          );
        }
        if (!("devicetype" in body)) {
          return plugin.json(
            [deconzError(ERR_MISSING_PARAMETER, "/", "missing parameters in body")],
            400,
          );
        }
        created++;
        // The plugin makes 10 random hexadecimal digits; these stay predictable.
        const key =
          typeof body.username === "string"
            ? body.username
            : `A0B1C2D${String(created).padStart(3, "0")}`;
        plugin.addApiKey(key);
        const whitelist = (plugin.get("/config") as { whitelist: Record<string, unknown> })
          .whitelist;
        whitelist[key] = {
          "create date": "2026-01-01T00:00:00",
          "last use date": "2026-01-01T00:00:00",
          name: body.devicetype,
        };
        return plugin.json([success({ username: key })]);
      },
    },
    {
      method: "GET",
      path: "/api/challenge",
      handle({ plugin }) {
        challenge = randomBytes(32).toString("hex");
        return plugin.json({ challenge });
      },
    },
    {
      method: "DELETE",
      path: "/api/config/password",
      handle: () => new Response(null, { status: 200 }),
    },
  ];

  return {
    routes,
    /** Phoscon › Gateway › Authenticate app. */
    unlock() {
      unlocked = true;
    },
  };
}
