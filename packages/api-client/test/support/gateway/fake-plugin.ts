/**
 * A fake `deconz-rest-plugin`, for testing gateway clients without hardware or
 * network. It is test code: it is never built nor published.
 *
 * It serves a fixture (`fixture.ts`) through an injectable `fetch`, applies
 * `PUT`/`PATCH` writes in memory, and pushes the matching events to the
 * sockets opened with its `WebSocket` class. It mirrors the plugin's
 * cross-cutting behaviour, checked against `lib/deconz-rest-plugin` at
 * `c12ae714`; route-specific behaviour is added with `routes` by the tickets
 * that need it.
 */
import { createHash } from "node:crypto";
import type { GatewayFixture } from "./fixture.ts";
import { FakeWebSocket } from "./websocket.ts";

/** The API key the fake plugin always accepts. */
export const FAKE_API_KEY = "FAKEAPIKEY";

/**
 * How the plugin talks to a client (`authorisation.cpp · checkApikeyAuthentication`):
 * a Hue or Echo client gets every non-200 status rewritten to 200.
 */
export type ApiMode = "normal" | "hue" | "echo";

/** `ApiVersion` of `rest_api.h`, picked from `Accept: application/vnd.ddel.vX`. */
export const ApiVersion = { v1: 0, v1Ddel: 1, v1_1Ddel: 2, v2Ddel: 3, v3Ddel: 4 } as const;
export type ApiVersion = (typeof ApiVersion)[keyof typeof ApiVersion];

// Ordered by largest version, as in `de_web_plugin.cpp · getAcceptHeaderApiVersion`.
const ACCEPT_VERSIONS: Array<[ApiVersion, string]> = [
  [ApiVersion.v3Ddel, "application/vnd.ddel.v3"],
  [ApiVersion.v2Ddel, "application/vnd.ddel.v2"],
  [ApiVersion.v1_1Ddel, "application/vnd.ddel.v1.1"],
  [ApiVersion.v1_1Ddel, "vnd.ddel.v1.1"],
  [ApiVersion.v1Ddel, "application/vnd.ddel.v1"],
  [ApiVersion.v1Ddel, "vnd.ddel.v1"],
];

/** The API version an `Accept` header selects (`de_web_plugin.cpp · ApiRequest`). */
export function acceptVersion(accept: string | null): ApiVersion {
  if (!accept || accept.length <= 4) return ApiVersion.v1; // rules out */*
  return ACCEPT_VERSIONS.find(([, value]) => accept.includes(value))?.[0] ?? ApiVersion.v1;
}

export interface DeconzErrorEntry {
  error: { type: number; address: string; description: string };
}

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!,
  );

/** One entry of the plugin's error array (`rest_api.cpp · errorToMap`), HTML-escaped. */
export function deconzError(type: number, address: string, description: string): DeconzErrorEntry {
  return { error: { type, address: escapeHtml(address), description: escapeHtml(description) } };
}

/** Error codes of `rest_api.h` used by the fake plugin. */
export const ERR = {
  UNAUTHORIZED_USER: 1,
  INVALID_JSON: 2,
  RESOURCE_NOT_AVAILABLE: 3,
  METHOD_NOT_AVAILABLE: 4,
  PARAMETER_NOT_AVAILABLE: 6,
} as const;

export interface RouteContext {
  request: Request;
  /** Values of the `:name` segments of the route path. */
  params: Record<string, string>;
  /** The path after `/api/<key>` (the whole path for a public route), without query string. */
  path: string;
  version: ApiVersion;
  plugin: FakePlugin;
}

/**
 * An extra route, matched on the path after `/api/<key>` (authenticated
 * requests only). Returning `undefined` falls through to the built-in handling.
 */
export interface FakeRoute {
  method: string;
  path: string;
  handle(context: RouteContext): Response | undefined | Promise<Response | undefined>;
}

export interface FakePluginOptions {
  fixture: GatewayFixture;
  /** More API keys to accept, besides `FAKE_API_KEY` and the fixture's whitelist. */
  apiKeys?: string[];
  mode?: ApiMode;
  routes?: FakeRoute[];
  /**
   * Routes matched on the whole decoded path (`/api`, `/api/challenge`) before
   * any API key check, for the requests the plugin serves without a key.
   */
  publicRoutes?: FakeRoute[];
}

export interface FakePlugin {
  /** Inject it as the client's `fetch`. Any host is accepted. */
  fetch: typeof globalThis.fetch;
  /** Inject it as the client's `WebSocket`. Any URL is accepted. */
  WebSocket: typeof globalThis.WebSocket;
  /** The sockets opened so far, in order. */
  readonly sockets: readonly WebSocket[];
  /** Switches the mode of every authenticated request. */
  mode: ApiMode;
  /** The current value at a path after `/api/<key>`, as stored (fixture's API version). */
  get(path: string): unknown;
  /** Stores a value at a path after `/api/<key>`, or removes it with `undefined`. */
  set(path: string, value: unknown): void;
  /** Pushes a message to every open socket; objects are serialized to JSON. */
  emit(message: unknown): void;
  /** Pushes the fixture's recorded events, in order. */
  replayEvents(): void;
  /** Closes every open socket with `code`, as a lost connection would. */
  closeSockets(code?: number, reason?: string): void;
  /** A JSON response, as the plugin sends it. */
  json(body: unknown, status?: number): Response;
  /** Accepts another API key (a key a route just created). */
  addApiKey(key: string): void;
  /** Stops accepting an API key (a key a route just revoked). */
  removeApiKey(key: string): void;
}

// Fields `rest_configuration.cpp · configToMap` only adds from `ApiVersion_1_DDEL`.
const DDEL_CONFIG_FIELDS = [
  "permitjoin",
  "permitjoinfull",
  "otauactive",
  "otaustate",
  "groupdelay",
  "discovery",
  "updatechannel",
  "fwneedupdate",
  "runmode",
  "fwversionupdate",
  "fwupdatestate",
  "announceurl",
  "announceinterval",
  "swcommit",
  "port",
  "system",
  "wifi",
  "homebridge",
  "homebridgepin",
  "homebridgeversion",
  "homebridgeupdateversion",
  "homebridgeupdate",
  "wifiavailable",
  "wifitype",
  "wifiname",
  "wificlientname",
  "wifichannel",
  "wifimgmt",
  "wifiip",
];
// Fields `rest_groups.cpp · groupToMap` only adds from `ApiVersion_1_DDEL`.
const DDEL_GROUP_FIELDS = ["hidden", "multideviceids", "lightsequence"];
// Fields `rest_lights.cpp · lightToMap` drops from `ApiVersion_3_DDEL`.
const PRE_V3_LIGHT_FIELDS = ["hascolor", "ctmax", "ctmin", "colorcapabilities"];

// The resources of `GET /api/<key>` (`rest_configuration.cpp · getFullState`).
const FULL_STATE = ["config", "lights", "groups", "sensors", "schedules", "rules", "resourcelinks"];

// The `GET` routes that handle `If-None-Match` (`getFullState`, `getConfig`,
// `getBasicConfig`, `getAllLights`, `getLightState`, `getAllGroups`,
// `getGroupAttributes`, `getAllSensors`, `getSensor`).
const ETAG_PATHS = /^(|\/config|\/(lights|groups|sensors)(\/[^/]+)?)$/;

// The resource type (`r`) of the events each module emits.
const EVENT_RESOURCES = new Set(["lights", "sensors", "groups"]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function etagOf(body: unknown) {
  return `"${createHash("md5").update(JSON.stringify(body)).digest("hex")}"`;
}

function forEachItem(collection: unknown, apply: (item: Record<string, unknown>) => void) {
  if (isObject(collection))
    for (const item of Object.values(collection)) if (isObject(item)) apply(item);
}

function viewLight(light: Record<string, unknown>, version: ApiVersion, requestPath: string) {
  if (version >= ApiVersion.v3Ddel) for (const field of PRE_V3_LIGHT_FIELDS) delete light[field];
  if (version >= ApiVersion.v2Ddel) {
    light._links = { self: { href: `${requestPath}/${String(light.uniqueid)}` } };
  }
}

function viewGroup(group: Record<string, unknown>, version: ApiVersion) {
  if (version < ApiVersion.v1Ddel) for (const field of DDEL_GROUP_FIELDS) delete group[field];
}

function viewConfig(config: unknown, version: ApiVersion) {
  if (isObject(config) && version < ApiVersion.v1Ddel) {
    for (const field of DDEL_CONFIG_FIELDS) delete config[field];
  }
}

/**
 * The body as a client with this API version sees it. The fixture holds the
 * view of the version it was recorded with (`meta.accept`).
 */
function versionView(path: string, stored: unknown, version: ApiVersion, requestPath: string) {
  const body = structuredClone(stored);
  const [, resource, id, ...rest] = path.split("/");
  if (path === "" && isObject(body)) {
    viewConfig(body.config, version);
    forEachItem(body.lights, (light) => viewLight(light, version, requestPath));
    forEachItem(body.groups, (group) => viewGroup(group, version));
  } else if (resource === "config" && id === undefined) {
    viewConfig(body, version);
  } else if (rest.length === 0 && (resource === "lights" || resource === "groups")) {
    const view = (item: Record<string, unknown>) =>
      resource === "lights" ? viewLight(item, version, requestPath) : viewGroup(item, version);
    if (id === undefined) forEachItem(body, view);
    else if (isObject(body)) view(body);
  }
  return body;
}

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function matchRoute(pattern: string, path: string): Record<string, string> | undefined {
  const expected = pattern.split("/");
  const actual = path.split("/");
  if (expected.length !== actual.length) return undefined;
  const params: Record<string, string> = {};
  for (const [index, segment] of expected.entries()) {
    const value = actual[index]!;
    if (segment.startsWith(":")) params[segment.slice(1)] = value;
    else if (segment !== value) return undefined;
  }
  return params;
}

export function createFakePlugin(options: FakePluginOptions): FakePlugin {
  const fixture = structuredClone(options.fixture);
  const resources = fixture.resources;
  const sockets: FakeWebSocket[] = [];
  const routes = options.routes ?? [];
  const publicRoutes = options.publicRoutes ?? [];
  let mode: ApiMode = options.mode ?? "normal";

  const whitelist = (resources["/config"] as { whitelist?: unknown } | undefined)?.whitelist;
  const apiKeys = new Set([
    FAKE_API_KEY,
    ...(options.apiKeys ?? []),
    ...(isObject(whitelist) ? Object.keys(whitelist) : []),
  ]);

  /** Resolves a path in the stored state: the longest recorded prefix, then object keys. */
  function get(path: string): unknown {
    if (path === "") {
      const state: Record<string, unknown> = {};
      for (const name of FULL_STATE)
        if (`/${name}` in resources) state[name] = resources[`/${name}`];
      return state;
    }
    if (Object.hasOwn(resources, path)) return resources[path];
    const segments = path.split("/").slice(1);
    for (let length = segments.length - 1; length > 0; length--) {
      const prefix = `/${segments.slice(0, length).join("/")}`;
      if (!Object.hasOwn(resources, prefix)) continue;
      let value: unknown = resources[prefix];
      for (const segment of segments.slice(length)) {
        if (!isObject(value) || !Object.hasOwn(value, segment)) return undefined;
        value = value[segment];
      }
      return value;
    }
    return undefined;
  }

  function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });
  }

  function emit(message: unknown) {
    const data = typeof message === "string" ? message : JSON.stringify(message);
    for (const socket of sockets) socket.deliver(data);
  }

  /** Serves a stored body, with `ETag` and 304 where the plugin supports them. */
  function serve(
    request: Request,
    path: string,
    stored: unknown,
    tagged: boolean,
    requestPath: string,
  ) {
    const version = acceptVersion(request.headers.get("Accept"));
    const body = versionView(path, stored, version, requestPath);
    if (!tagged) return json(body);
    const etag = etagOf(stored);
    if (request.headers.get("If-None-Match") === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    return json(body, 200, { ETag: etag });
  }

  /** `PUT`/`PATCH`: sets the known keys and answers Hue-style, then emits the event. */
  async function write(request: Request, path: string): Promise<Response> {
    const target = get(path);
    if (!isObject(target)) {
      return json(
        [deconzError(ERR.RESOURCE_NOT_AVAILABLE, path, `resource, ${path}, not available`)],
        404,
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(await request.text());
    } catch {
      body = undefined;
    }
    if (!isObject(body)) {
      return json([deconzError(ERR.INVALID_JSON, path, "body contains invalid JSON")], 400);
    }

    const isConfig = path === "/config";
    const list: unknown[] = [];
    const changed: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body)) {
      if (Object.hasOwn(target, key)) {
        target[key] = value;
        changed[key] = value;
        // The basic config shares its values with the full one (`gwName`…).
        if (isConfig && Object.hasOwn(fixture.basicConfig, key)) fixture.basicConfig[key] = value;
        list.push({ success: { [`${path}/${key}`]: value } });
      } else if (!isConfig) {
        // `PUT /config` ignores unknown keys (`rest_configuration.cpp · modifyConfig`).
        list.push(
          deconzError(
            ERR.PARAMETER_NOT_AVAILABLE,
            `${path}/${key}`,
            `parameter, ${key}, not available`,
          ),
        );
      }
    }

    const [, resource, id, sub, ...rest] = path.split("/");
    if (
      Object.keys(changed).length > 0 &&
      resource &&
      EVENT_RESOURCES.has(resource) &&
      id &&
      rest.length === 0
    ) {
      const item = get(`/${resource}/${id}`);
      const uniqueid = isObject(item) && resource !== "groups" ? item.uniqueid : undefined;
      emit({
        t: "event",
        e: "changed",
        r: resource,
        id,
        ...(uniqueid === undefined ? {} : { uniqueid }),
        [sub ?? "attr"]: changed,
      });
    }

    const status = Object.keys(changed).length > 0 || list.length === 0 ? 200 : 400;
    return json(list, status);
  }

  /**
   * `path` is the pathname after `/api/<key>`, used to match routes; `lookup`
   * adds the query string when the fixture has a body for it.
   */
  async function authenticated(
    request: Request,
    path: string,
    lookup: string,
    requestPath: string,
  ) {
    const method = request.method;
    const version = acceptVersion(request.headers.get("Accept"));
    for (const route of routes) {
      if (route.method !== method) continue;
      const params = matchRoute(route.path, path);
      if (!params) continue;
      const response = await route.handle({ request, params, path, version, plugin });
      if (response) return response;
    }

    const value = get(lookup);
    if (method === "GET" && value !== undefined) {
      return serve(request, path, value, lookup === path && ETAG_PATHS.test(path), requestPath);
    }
    if ((method === "PUT" || method === "PATCH") && path !== "") return write(request, path);

    // `de_web_plugin.cpp · handleHttpRequest`, fallback errors of an authorized request.
    const resource = path || "/";
    if (method === "GET") {
      return json(
        [deconzError(ERR.RESOURCE_NOT_AVAILABLE, resource, `resource, ${resource}, not available`)],
        404,
      );
    }
    return json(
      [
        deconzError(
          ERR.METHOD_NOT_AVAILABLE,
          resource,
          `method, ${method}, not available for resource, ${resource}`,
        ),
      ],
      404,
    );
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // The plugin dispatches on the decoded path.
    const segments = url.pathname.split("/").slice(1).map(decodeSegment);
    const isBasicConfig =
      request.method === "GET" &&
      segments[0] === "api" &&
      ((segments.length === 2 && segments[1] === "config") ||
        (segments.length === 3 && segments[2] === "config" && !apiKeys.has(segments[1]!)));
    if (isBasicConfig) {
      return serve(request, "/api/config", fixture.basicConfig, true, url.pathname);
    }

    const fullPath = `/${segments.join("/")}`;
    for (const route of publicRoutes) {
      if (route.method !== request.method) continue;
      const params = matchRoute(route.path, fullPath);
      if (!params) continue;
      const version = acceptVersion(request.headers.get("Accept"));
      const response = await route.handle({ request, params, path: fullPath, version, plugin });
      if (response) return response;
    }

    const key = segments[0] === "api" ? segments[1] : undefined;
    const path = segments.length > 2 ? `/${segments.slice(2).join("/")}` : "";
    if (key === undefined || !apiKeys.has(key)) {
      return json([deconzError(ERR.UNAUTHORIZED_USER, path || "/", "unauthorized user")], 403);
    }

    const pathWithQuery = `${path}${url.search}`;
    const response = await authenticated(
      request,
      path,
      url.search && Object.hasOwn(resources, pathWithQuery) ? pathWithQuery : path,
      url.pathname,
    );
    // `de_web_plugin.cpp · sendResponse`: "some client may not be prepared for http
    // return codes other than 200 OK".
    if (mode !== "normal" && response.status !== 200) {
      return new Response(response.body, { status: 200, headers: response.headers });
    }
    return response;
  }

  const plugin: FakePlugin = {
    fetch: (async (input, init) => {
      const request = new Request(input, init);
      // Like the native fetch: an aborted request is never sent.
      if (request.signal.aborted) {
        throw request.signal.reason ?? new DOMException("This operation was aborted", "AbortError");
      }
      return handle(request);
    }) as typeof globalThis.fetch,
    WebSocket: class extends FakeWebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        sockets.push(this);
      }
    } as unknown as typeof globalThis.WebSocket,
    get sockets() {
      return [...sockets] as unknown as WebSocket[];
    },
    get mode() {
      return mode;
    },
    set mode(value) {
      mode = value;
    },
    get,
    set(path, value) {
      if (value === undefined) delete resources[path];
      else resources[path] = value;
    },
    emit,
    replayEvents() {
      for (const { message } of fixture.events) emit(message);
    },
    closeSockets(code = 1006, reason = "") {
      for (const socket of sockets) socket.drop(code, reason);
    },
    json: (body, status) => json(body, status),
    addApiKey: (key) => void apiKeys.add(key),
    removeApiKey: (key) => void apiKeys.delete(key),
  };
  return plugin;
}
