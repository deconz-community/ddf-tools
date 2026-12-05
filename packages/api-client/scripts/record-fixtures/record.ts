/**
 * Reads everything a fixture holds from a real gateway. Only `GET` requests are
 * sent: every call goes through `readOnlyFetch`.
 */
import { encodePathSegment } from "../../src/core/path.ts";
import type { GatewayFixture, RecordedEvent } from "../../test/support/gateway/fixture.ts";

/** The `Accept` header of every read; the gateway client sends the same by default. */
export const RECORD_ACCEPT = "application/vnd.ddel.v1.1";

// The collections read after `/config`, relative to `/api/<key>`.
export const COLLECTIONS = [
  "/lights",
  "/sensors",
  "/groups",
  "/devices",
  "/alarmsystems",
  "/rules",
  "/schedules",
  "/resourcelinks",
  "/userparameter",
  "/capabilities",
  "/info/timezones",
];

const MAX_DESCRIPTOR_PAGES = 100;

export interface RecordOptions {
  /** The gateway's base URL, such as `http://192.168.1.10:80`. */
  url: string;
  apiKey: string;
  fetch?: typeof globalThis.fetch;
  WebSocket?: typeof globalThis.WebSocket;
  /** How long to record websocket events, in seconds; 0 skips them. */
  eventsDuration: number;
  /** Overrides the websocket URL deduced from `url` and `/config`. */
  websocketUrl?: string;
  now?: () => Date;
  log?: (line: string) => void;
}

/** Wraps a `fetch` so that anything but a `GET` is rejected before it is sent. */
export function readOnlyFetch(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return (async (input, init) => {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    if (method !== "GET") {
      throw new Error(
        `record-fixtures only reads: refusing to send ${method} ${String(input instanceof Request ? input.url : input)}.`,
      );
    }
    return fetch(input, init);
  }) as typeof globalThis.fetch;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const trimSlashes = (url: string) => url.replace(/\/+$/, "");

export async function recordFixtures(options: RecordOptions): Promise<GatewayFixture> {
  const fetch = readOnlyFetch(options.fetch ?? globalThis.fetch);
  const log = options.log ?? (() => {});
  const baseUrl = trimSlashes(options.url);
  const unavailable: Record<string, number> = {};
  const resources: Record<string, unknown> = {};

  async function get(url: string): Promise<{ status: number; body: unknown }> {
    const response = await fetch(url, { method: "GET", headers: { Accept: RECORD_ACCEPT } });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      // Kept as text: the gateway sent something that is not JSON.
    }
    return { status: response.status, body };
  }

  /** Reads one path after `/api/<key>` into `resources`. */
  async function read(path: string): Promise<unknown> {
    const { status, body } = await get(
      `${baseUrl}/api/${encodeURIComponent(options.apiKey)}${encodePath(path)}`,
    );
    // Errors come back as `[{"error": …}]`, with a 200 in Hue/Echo mode.
    const isError =
      Array.isArray(body) && body.length > 0 && isObject(body[0]) && "error" in body[0];
    if (status !== 200 || isError) {
      unavailable[path] = status;
      log(`  ${path}: ${status}${isError ? " (error)" : ""}`);
      return undefined;
    }
    resources[path] = body;
    log(`  ${path}`);
    return body;
  }

  log(`GET ${baseUrl}/api/config`);
  const basic = await get(`${baseUrl}/api/config`);
  if (basic.status !== 200 || !isObject(basic.body)) {
    throw new Error(`GET /api/config answered ${basic.status}: is ${baseUrl} a deCONZ gateway?`);
  }

  log("GET /api/<key>/…");
  // With an invalid key, `/api/<key>/config` still answers 200 with the basic
  // config; only the full config has a whitelist.
  const config = await read("/config");
  if (!isObject(config) || !("whitelist" in config)) {
    throw new Error(
      `The API key was rejected (GET /api/<key>/config answered ${unavailable["/config"] ?? "the basic config"}).`,
    );
  }

  for (const path of COLLECTIONS) await read(path);

  const groups = resources["/groups"];
  if (isObject(groups)) {
    for (const id of Object.keys(groups)) {
      const scenes = await read(`/groups/${id}/scenes`);
      if (isObject(scenes))
        for (const sid of Object.keys(scenes)) await read(`/groups/${id}/scenes/${sid}`);
    }
  }

  const devices = resources["/devices"];
  if (Array.isArray(devices)) {
    for (const uniqueid of devices)
      if (typeof uniqueid === "string") await read(`/devices/${uniqueid}`);
  }

  let page = await read("/ddf/descriptors");
  for (let count = 1; count < MAX_DESCRIPTOR_PAGES; count++) {
    const next = isObject(page) ? page.next : undefined;
    if (typeof next !== "number" && typeof next !== "string") break;
    page = await read(`/ddf/descriptors?next=${encodeURIComponent(next)}`);
  }

  const events = await recordEvents(options, config, log);

  const field = (name: string) =>
    typeof config[name] === "string" ? (config[name] as string) : null;
  return {
    meta: {
      firmware: field("fwversion"),
      plugin: field("swversion"),
      pluginCommit: field("swcommit"),
      apiversion: field("apiversion"),
      accept: RECORD_ACCEPT,
      recordedAt: (options.now?.() ?? new Date()).toISOString(),
      eventsDuration: options.eventsDuration,
      unavailable,
    },
    basicConfig: basic.body,
    resources,
    events,
  };
}

/** Encodes each segment of a path as the client does, keeping `/` and a trailing query string. */
function encodePath(path: string) {
  const [pathname = "", query] = path.split("?");
  const encoded = pathname.split("/").map(encodePathSegment).join("/");
  return query === undefined ? encoded : `${encoded}?${query}`;
}

/** The websocket URL the gateway client deduces: `wss` + `websocketport_wss` behind HTTPS. */
export function websocketUrlFor(url: string, config: Record<string, unknown>): string {
  const base = new URL(url);
  const secure = base.protocol === "https:";
  const port = secure ? config.websocketport_wss : config.websocketport;
  if (typeof port !== "number") {
    throw new Error(
      `The config has no ${secure ? "websocketport_wss" : "websocketport"}: pass --websocket-url.`,
    );
  }
  return `${secure ? "wss" : "ws"}://${base.hostname}:${port}`;
}

async function recordEvents(
  options: RecordOptions,
  config: Record<string, unknown>,
  log: (line: string) => void,
): Promise<RecordedEvent[]> {
  const events: RecordedEvent[] = [];
  if (options.eventsDuration <= 0) return events;
  const WebSocketClass = options.WebSocket ?? globalThis.WebSocket;
  const url = options.websocketUrl ?? websocketUrlFor(options.url, config);
  log(`Recording websocket events from ${url} for ${options.eventsDuration} s…`);

  const socket = new WebSocketClass(url);
  let started = Date.now();
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer);
      resolve();
    };
    socket.addEventListener("open", () => {
      started = Date.now();
      timer = setTimeout(() => {
        timer = undefined;
        socket.close();
        finish();
      }, options.eventsDuration * 1000);
    });
    socket.addEventListener("message", (event: MessageEvent) => {
      const data = String(event.data);
      let message: unknown = data;
      try {
        message = JSON.parse(data);
      } catch {
        // Kept as text.
      }
      events.push({ at: Date.now() - started, message });
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(
        new Error(`The websocket ${url} failed: pass --websocket-url or --events-duration 0.`),
      );
    });
    socket.addEventListener("close", () => {
      if (timer !== undefined) log("The websocket closed before the end of the recording.");
      finish();
    });
  });
  log(`  ${events.length} events`);
  return events;
}
