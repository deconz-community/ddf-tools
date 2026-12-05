/**
 * Route-specific behaviour of the fake plugin for the `device`, `ddf`,
 * `alarm-system`, `touchlink` and `userparameter` modules and the keyless file
 * upload, checked against `lib/deconz-rest-plugin` at `c12ae714`. Reads the
 * fixture holds are the fake plugin's built-in behaviour.
 */
import { createHash } from "node:crypto";
import { bundleHash } from "./ddf-bundle.ts";
import { deconzError, ERR, type FakePlugin, type FakeRoute } from "./fake-plugin.ts";

const ERR_MISSING_PARAMETER = 5;
const ERR_INVALID_VALUE = 7;

/** The JSON body; reads a clone, so that a route falling through leaves it to the next one. */
async function readJson(request: Request): Promise<unknown> {
  const text = await request.clone().text();
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const success = (value: unknown) => ({ success: value });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An empty answer, as the plugin sends when a handler sets only a status. */
const empty = (status: number) => new Response(null, { status });

function devices(plugin: FakePlugin): string[] {
  const list = plugin.get("/devices");
  return Array.isArray(list) ? (list as string[]) : [];
}

/**
 * `getDevice`, `getDeviceDDF`: an unknown device gets a 404 without a body.
 * A known device falls through to the fixture.
 */
function unknownDeviceRoute(path: string): FakeRoute {
  return {
    method: "GET",
    path,
    handle: ({ params, plugin }) =>
      devices(plugin).includes(params.uniqueid!) ? undefined : empty(404),
  };
}

const deviceRoutes: FakeRoute[] = [
  unknownDeviceRoute("/devices/:uniqueid"),
  unknownDeviceRoute("/devices/:uniqueid/ddf"),
  unknownDeviceRoute("/devices/:uniqueid/ddffull"),
  {
    method: "PUT",
    path: "/devices/:uniqueid/ddf/reload",
    handle: ({ params, plugin }) => plugin.json([success({ reload: params.uniqueid })]),
  },
  {
    method: "PUT",
    path: "/devices/:uniqueid/ddf/policy",
    async handle({ request, params, plugin }) {
      const address = `/devices/${params.uniqueid}/ddf/policy`;
      const item = plugin.get(`/devices/${params.uniqueid}`);
      if (!devices(plugin).includes(params.uniqueid!)) {
        return plugin.json(
          [
            deconzError(
              ERR.RESOURCE_NOT_AVAILABLE,
              address,
              `resource, /devices/${params.uniqueid}, not available`,
            ),
          ],
          404,
        );
      }
      const body = await readJson(request);
      if (!isObject(body)) {
        return plugin.json(
          [deconzError(ERR.INVALID_JSON, address, "body contains invalid JSON")],
          400,
        );
      }
      const { policy, hash } = body;
      if (typeof policy !== "string" || (policy === "pin" && typeof hash !== "string")) {
        return plugin.json(
          [deconzError(ERR_MISSING_PARAMETER, address, "missing parameters in body")],
          400,
        );
      }
      if (!["latest_prefer_stable", "latest", "pin", "raw_json"].includes(policy)) {
        return plugin.json(
          [
            deconzError(
              ERR_INVALID_VALUE,
              address,
              `invalid value, ${policy}, for parameter, policy`,
            ),
          ],
          400,
        );
      }
      if (isObject(item)) {
        item.ddf_policy = policy;
        if (policy === "pin") item.ddf_hash = hash;
      }
      const list = [success({ [address]: policy })];
      if (policy === "pin") {
        list.push(success({ [`/devices/${params.uniqueid}/ddf/hash`]: hash }));
      }
      return plugin.json(list);
    },
  },
  {
    method: "PUT",
    path: "/devices/:uniqueid/installcode",
    async handle({ request, params, plugin }) {
      const address = `/devices/${params.uniqueid}/installcode`;
      const body = await readJson(request);
      if (!isObject(body) || Object.keys(body).length === 0) {
        return plugin.json(
          [deconzError(ERR.INVALID_JSON, address, "body contains invalid JSON")],
          400,
        );
      }
      const code = body.installcode;
      if (typeof code !== "string" || code === "") {
        return plugin.json(
          [deconzError(ERR_MISSING_PARAMETER, address, "missing parameters in body")],
          400,
        );
      }
      // The plugin computes the AES-MMO hash; any 16 bytes do for a fake.
      const mmohash = createHash("md5").update(code).digest("hex").toUpperCase();
      return plugin.json([success({ installcode: code, mmohash })]);
    },
  },
];

const ERR_INVALID_DDF_BUNDLE = 12;

/** `REST_DDF_PostBundles`, `REST_DDF_GetBundle`: bundles kept in memory, by hash. */
function bundleRoutes(): FakeRoute[] {
  const bundles = new Map<string, Uint8Array<ArrayBuffer>>();
  const invalid = (plugin: FakePlugin) =>
    plugin.json(
      [
        deconzError(
          ERR_INVALID_DDF_BUNDLE,
          "/ddf/bundles",
          "body contains invalid DDF bundle(s) data",
        ),
      ],
      400,
    );
  return [
    {
      method: "POST",
      path: "/ddf/bundles",
      async handle({ request, plugin }) {
        if (!request.headers.get("Content-Type")?.startsWith("multipart/form-data")) {
          return invalid(plugin);
        }
        // The plugin reads the first part, whatever its name.
        const [part] = [...(await request.formData()).values()];
        if (!(part instanceof Blob)) return invalid(plugin);
        const bytes = new Uint8Array(await part.arrayBuffer());
        const hash = bundleHash(bytes);
        if (!hash) return invalid(plugin);
        bundles.set(hash, bytes);
        return plugin.json([success({ id: hash })]);
      },
    },
    {
      method: "GET",
      path: "/ddf/bundles/:hash",
      handle({ params, plugin }) {
        const hash = params.hash!.toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(hash)) return empty(400);
        const bytes = bundles.get(hash);
        if (!bytes) {
          const address = `/ddf/bundles/${hash}`;
          return plugin.json(
            [
              deconzError(
                ERR.RESOURCE_NOT_AVAILABLE,
                address,
                `resource, ${address}, not available`,
              ),
            ],
            404,
          );
        }
        return new Response(bytes, {
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Disposition": `attachment; filename="${hash}.ddb"`,
          },
        });
      },
    },
  ];
}

/** The PIN code of every alarm system of the fixture, until `setConfig` changes it. */
export const FAKE_ALARM_CODE = "1234";

const ARM_MODES: Record<string, string> = {
  disarm: "disarmed",
  arm_stay: "armed_stay",
  arm_night: "armed_night",
  arm_away: "armed_away",
};

const ALARM_TRIGGERS = ["presence", "vibration", "open", "buttonevent", "on"];

/** The handlers of `rest_alarmsystems.cpp`, and the events of `alarm_system_event_handler.cpp`. */
function alarmSystemRoutes(): FakeRoute[] {
  const codes = new Map<string, string>();
  const codeOf = (id: string) => codes.get(id) ?? FAKE_ALARM_CODE;

  const error = (plugin: FakePlugin, status: number, type: number, address: string, text: string) =>
    plugin.json([deconzError(type, address, text)], status);

  /** The alarm system and the parsed body, or the plugin's error. */
  async function prepare(
    request: Request,
    id: string,
    plugin: FakePlugin,
  ): Promise<{ system: Record<string, unknown>; body: Record<string, unknown> } | Response> {
    const system = plugin.get(`/alarmsystems/${id}`);
    if (!isObject(system)) {
      return error(
        plugin,
        404,
        ERR.RESOURCE_NOT_AVAILABLE,
        `/alarmsystems/${id}`,
        `resource, /alarmsystems/${id}, not available`,
      );
    }
    const body = await readJson(request);
    if (!isObject(body) || Object.keys(body).length === 0) {
      return error(
        plugin,
        400,
        ERR.INVALID_JSON,
        `/alarmsystems/${id}`,
        "body contains invalid JSON",
      );
    }
    return { system, body };
  }

  const emit = (plugin: FakePlugin, id: string, kind: string, value: unknown) =>
    plugin.emit({ t: "event", e: "changed", r: "alarmsystems", id, [kind]: value });

  return [
    {
      method: "PUT",
      path: "/alarmsystems/:id",
      async handle({ request, params, plugin }) {
        const prepared = await prepare(request, params.id!, plugin);
        if (prepared instanceof Response) return prepared;
        const { system, body } = prepared;
        const list: unknown[] = [];
        for (const [key, value] of Object.entries(body)) {
          if (key !== "name") {
            return plugin.json(
              [
                ...list,
                deconzError(
                  ERR.PARAMETER_NOT_AVAILABLE,
                  `/alarmsystems/${params.id}/${key}`,
                  `parameter, ${key}, not available`,
                ),
              ],
              404,
            );
          }
          system.name = value;
          list.push(success({ [`/alarmsystems/${params.id}/name`]: value }));
        }
        emit(plugin, params.id!, "attr", { name: system.name });
        return plugin.json(list);
      },
    },
    {
      method: "PUT",
      path: "/alarmsystems/:id/config",
      async handle({ request, params, plugin }) {
        const prepared = await prepare(request, params.id!, plugin);
        if (prepared instanceof Response) return prepared;
        const config = prepared.system.config as Record<string, unknown>;
        const list: unknown[] = [];
        for (const [key, value] of Object.entries(prepared.body)) {
          if (key === "code0") {
            codes.set(params.id!, String(value));
            config.configured = true;
            list.push(success({ [`/alarmsystems/${params.id}/config/configured`]: true }));
          } else if (key in config && key !== "armmode" && key !== "configured") {
            config[key] = value;
            list.push(success({ [`/alarmsystems/${params.id}/config/${key}`]: value }));
          } else {
            return plugin.json(
              [
                ...list,
                deconzError(
                  ERR.PARAMETER_NOT_AVAILABLE,
                  `/alarmsystems/${params.id}/${key}`,
                  `parameter, ${key}, not available`,
                ),
              ],
              404,
            );
          }
        }
        emit(plugin, params.id!, "config", { ...config });
        return plugin.json(list);
      },
    },
    {
      method: "PUT",
      path: "/alarmsystems/:id/device/:uniqueid",
      async handle({ request, params, plugin }) {
        const { id, uniqueid } = params as { id: string; uniqueid: string };
        const system = plugin.get(`/alarmsystems/${id}`);
        const address = `/alarmsystems/${id}/device/${uniqueid}`;
        const notAvailable = () =>
          error(
            plugin,
            404,
            ERR.RESOURCE_NOT_AVAILABLE,
            `/alarmsystems/${id}`,
            `resource, ${address}, not available`,
          );
        if (!isObject(system)) return notAvailable();
        const sensor = Object.values(plugin.get("/sensors") as Record<string, unknown>).find(
          (item) => isObject(item) && item.uniqueid === uniqueid,
        ) as Record<string, unknown> | undefined;
        if (!sensor) return notAvailable();
        const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
        // The plugin tells keypads by their IAS ACE output cluster; the fixture has no fingerprint.
        const keypad = sensor.type === "ZHAAncillaryControl";
        const armmask = body.armmask;
        if (armmask !== undefined && (typeof armmask !== "string" || !/^[ASN]+$/.test(armmask))) {
          return error(
            plugin,
            404,
            ERR_INVALID_VALUE,
            `${address}/armmask`,
            `invalid value, ${JSON.stringify(armmask)}, for parameter, armmask`,
          );
        }
        if (armmask === undefined && !keypad) {
          return error(plugin, 404, ERR_MISSING_PARAMETER, address, "missing parameter, armmask");
        }
        const state = isObject(sensor.state) ? sensor.state : {};
        const trigger =
          typeof body.trigger === "string" ? body.trigger.replace("state/", "") : undefined;
        const triggers = trigger === undefined ? ALARM_TRIGGERS : [trigger];
        if (!keypad && !triggers.some((name) => ALARM_TRIGGERS.includes(name) && name in state)) {
          return notAvailable();
        }
        (system.devices as Record<string, unknown>)[uniqueid] = {
          armmask: typeof armmask === "string" ? armmask : "none",
        };
        return plugin.json([success({ added: address })]);
      },
    },
    {
      method: "DELETE",
      path: "/alarmsystems/:id/device/:uniqueid",
      handle({ params, plugin }) {
        const { id, uniqueid } = params as { id: string; uniqueid: string };
        const devices = plugin.get(`/alarmsystems/${id}/devices`);
        const address = `/alarmsystems/${id}/device/${uniqueid}`;
        if (!isObject(devices) || !(uniqueid in devices)) {
          return error(
            plugin,
            404,
            ERR.RESOURCE_NOT_AVAILABLE,
            `/alarmsystems/${id}`,
            `resource, ${address}, not available`,
          );
        }
        delete devices[uniqueid];
        return plugin.json([success({ removed: address })]);
      },
    },
    {
      method: "PUT",
      path: "/alarmsystems/:id/:operation",
      async handle({ request, params, plugin }) {
        const { id, operation } = params as { id: string; operation: string };
        const armmode = ARM_MODES[operation];
        if (!armmode) return undefined;
        const prepared = await prepare(request, id, plugin);
        if (prepared instanceof Response) return prepared;
        const { system, body } = prepared;
        if (!("code0" in body)) {
          return error(
            plugin,
            400,
            ERR_MISSING_PARAMETER,
            `/alarmsystems/${id}`,
            "missing parameter, code0",
          );
        }
        if (String(body.code0) !== codeOf(id)) {
          return error(
            plugin,
            400,
            ERR_INVALID_VALUE,
            `/alarmsystems/${id}/code0`,
            `invalid value, ${String(body.code0)}, for parameter, code0`,
          );
        }
        const config = system.config as Record<string, unknown>;
        config.armmode = armmode;
        emit(plugin, id, "config", { ...config });
        return plugin.json([success({ [`/alarmsystems/${id}/config/armmode`]: armmode })]);
      },
    },
  ];
}

/** The handlers of `rest_touchlink.cpp`: answers without a body. */
function touchlinkRoutes(): FakeRoute[] {
  const scanned = (plugin: FakePlugin, id: string) => {
    const scan = plugin.get("/touchlink/scan");
    return isObject(scan) && isObject(scan.result) && id in scan.result;
  };
  const action = (name: string): FakeRoute => ({
    method: "POST",
    path: `/touchlink/:id/${name}`,
    handle: ({ params, plugin }) => empty(scanned(plugin, params.id!) ? 200 : 404),
  });
  return [
    {
      method: "POST",
      path: "/touchlink/scan",
      handle({ plugin }) {
        const scan = plugin.get("/touchlink/scan");
        if (isObject(scan)) scan.scanstate = "scanning";
        return empty(200);
      },
    },
    action("identify"),
    action("reset"),
  ];
}

const ERR_DUPLICATE_EXIST = 100;

/** The handlers of `rest_userparameter.cpp`: values stored as the request's text. */
function userParameterRoutes(): FakeRoute[] {
  const stored = (plugin: FakePlugin) => plugin.get("/userparameter") as Record<string, string>;
  const userparameterError = (plugin: FakePlugin, text: string) =>
    plugin.json([{ error: { "/config/userparameter": text } }], 404);
  return [
    {
      method: "POST",
      path: "/userparameter",
      async handle({ request, plugin }) {
        const text = await request.text();
        if (text === "") {
          return plugin.json(
            [deconzError(ERR_INVALID_VALUE, "/userparameter", "invalid value for userparameter")],
            400,
          );
        }
        const values = stored(plugin);
        let id = 1;
        while (String(id) in values) id++;
        values[String(id)] = text;
        return plugin.json([success({ id: String(id) })]);
      },
    },
    {
      method: "POST",
      path: "/userparameter/:key",
      async handle({ request, params, plugin }) {
        const values = stored(plugin);
        if (params.key! in values) {
          return plugin.json(
            [
              deconzError(
                ERR_DUPLICATE_EXIST,
                "config/userparameter",
                `key ${params.key} already exists`,
              ),
            ],
            400,
          );
        }
        values[params.key!] = await request.text();
        return plugin.json([success({ "/config/userparameter": `added new ${params.key}` })]);
      },
    },
    {
      method: "PUT",
      path: "/userparameter/:key",
      async handle({ request, params, plugin }) {
        const values = stored(plugin);
        const existed = params.key! in values;
        values[params.key!] = await request.text();
        return plugin.json([
          success({
            "/config/userparameter": `${existed ? "updated" : "added new"} ${params.key}`,
          }),
        ]);
      },
    },
    {
      method: "GET",
      path: "/userparameter/:key",
      handle({ params, plugin }) {
        const values = stored(plugin);
        if (!(params.key! in values)) {
          return userparameterError(plugin, `key ${params.key} not found`);
        }
        return plugin.json({ [params.key!]: values[params.key!] });
      },
    },
    {
      method: "DELETE",
      path: "/userparameter/:key",
      handle({ params, plugin }) {
        const values = stored(plugin);
        if (!(params.key! in values)) {
          return userparameterError(plugin, `key ${params.key} not found`);
        }
        delete values[params.key!];
        return plugin.json([success({ "/config/userparameter": `key ${params.key} removed` })]);
      },
    },
  ];
}

/** The authenticated routes of the modules this file covers. */
export function extraRoutes(): FakeRoute[] {
  return [
    ...deviceRoutes,
    ...bundleRoutes(),
    ...alarmSystemRoutes(),
    ...touchlinkRoutes(),
    ...userParameterRoutes(),
  ];
}

/** The routes this file covers that the plugin serves without an API key. */
export function extraPublicRoutes(): FakeRoute[] {
  return [
    {
      // `de_web_plugin.cpp · handleHttpRequest`: the backup `config/import` restores.
      method: "POST",
      path: "/api/fileupload",
      handle: ({ request }) =>
        empty(request.headers.get("Content-Type")?.startsWith("multipart/form-data") ? 200 : 400),
    },
  ];
}
