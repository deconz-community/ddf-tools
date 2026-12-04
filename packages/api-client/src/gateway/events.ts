import { z } from "zod";
import { ApiError } from "../core/error.js";
import type { GatewayClient } from "./client.js";
import * as config from "./endpoints/config.js";

const values = z.record(z.string(), z.unknown());

const resourceEvent = <R extends string>(r: R, item: string) =>
  z.looseObject({
    t: z.literal("event"),
    e: z.enum(["added", "changed", "deleted"]),
    r: z.literal(r),
    id: z.string(),
    uniqueid: z.string().optional(),
    /** On `changed`: the attributes, state or config values that changed. */
    attr: values.optional(),
    state: values.optional(),
    config: values.optional(),
    /** On `added`: the whole resource. */
    [item]: values.optional(),
  });

/** A light was added, changed or deleted (`rest_lights.cpp · handleLightEvent`). */
export const lightEventSchema = resourceEvent("lights", "light");
/** A sensor was added, changed or deleted (`rest_sensors.cpp · handleSensorEvent`). */
export const sensorEventSchema = resourceEvent("sensors", "sensor");
/** A group was added, changed or deleted (`rest_groups.cpp · handleGroupEvent`). */
export const groupEventSchema = resourceEvent("groups", "group");
/**
 * A scene was recalled, by the REST API or by a switch
 * (`de_web_plugin.cpp · handleSceneClusterIndication`). `gid` is its group.
 */
export const sceneCalledEventSchema = z.looseObject({
  t: z.literal("event"),
  e: z.literal("scene-called"),
  r: z.literal("scenes"),
  gid: z.string(),
  scid: z.string(),
});

/**
 * An alarm system changed (`alarm_system_event_handler.cpp · pushEventToWebsocket`):
 * every `attr`, `config` or `state` value of the changed kind.
 */
export const alarmSystemEventSchema = z.looseObject({
  t: z.literal("event"),
  e: z.literal("changed"),
  r: z.literal("alarmsystems"),
  id: z.string(),
  attr: values.optional(),
  config: values.optional(),
  state: values.optional(),
});

/** Every websocket event the client recognizes. */
export const gatewayEventSchema = z.union([
  lightEventSchema,
  sensorEventSchema,
  groupEventSchema,
  sceneCalledEventSchema,
  alarmSystemEventSchema,
]);

export type GatewayEvent = z.output<typeof gatewayEventSchema>;

/**
 * One websocket message: a recognized event, or anything else as received
 * (parsed JSON, or the text when it is not JSON).
 */
export type GatewayEventMessage =
  | { valid: true; event: GatewayEvent }
  | { valid: false; raw: unknown };

export interface EventsOptions {
  /** Closes the websocket and ends the iteration. */
  signal?: AbortSignal;
}

/** Reads one websocket message. */
export function parseEventMessage(data: unknown): GatewayEventMessage {
  let message: unknown = data;
  if (typeof data === "string") {
    try {
      message = JSON.parse(data);
    } catch {
      return { valid: false, raw: data };
    }
  }
  const parsed = gatewayEventSchema.safeParse(message);
  return parsed.success ? { valid: true, event: parsed.data } : { valid: false, raw: message };
}

/**
 * The websocket URL: `websocketUrl` when given; otherwise the host of
 * `baseUrl`, with `wss://` and `websocketport_wss` when `baseUrl` is `https`,
 * `ws://` and `websocketport` when it is not.
 */
export async function resolveWebsocketUrl(gateway: GatewayClient): Promise<string> {
  const { websocketUrl, baseUrl } = gateway.options;
  if (websocketUrl) return websocketUrl;
  const settings = await gateway.request(config.get);
  const base = new URL(baseUrl);
  const secure = base.protocol === "https:";
  const port = secure ? settings.websocketport_wss : settings.websocketport;
  if (typeof port !== "number") {
    throw new ApiError({
      kind: "parse",
      code: "missing_websocket_port",
      message: `The gateway's configuration has no ${secure ? "websocketport_wss" : "websocketport"}; set websocketUrl.`,
    });
  }
  return `${secure ? "wss" : "ws"}://${base.hostname}:${port}`;
}

export async function* openEvents(
  gateway: GatewayClient,
  options: EventsOptions = {},
): AsyncGenerator<GatewayEventMessage, void, undefined> {
  const url = await resolveWebsocketUrl(gateway);
  const WebSocketClass = gateway.options.WebSocket ?? globalThis.WebSocket;
  if (!WebSocketClass) {
    throw new ApiError({
      kind: "network",
      code: "websocket_unavailable",
      message: "No WebSocket implementation: pass the WebSocket option.",
      url,
    });
  }
  if (options.signal?.aborted) return;

  const socket = new WebSocketClass(url);
  const queue: GatewayEventMessage[] = [];
  let opened = false;
  let closed = false;
  let failure: ApiError | undefined;
  let wake: (() => void) | undefined;
  const notify = () => {
    wake?.();
    wake = undefined;
  };

  socket.addEventListener("open", () => {
    opened = true;
  });
  socket.addEventListener("message", (event) => {
    queue.push(parseEventMessage(event.data));
    notify();
  });
  socket.addEventListener("close", (event) => {
    if (!opened && !options.signal?.aborted) {
      failure = new ApiError({
        kind: "network",
        code: "websocket_failed",
        message: `The websocket ${url} closed before it opened (code ${event.code}).`,
        url,
      });
    }
    closed = true;
    notify();
  });
  // Ends the iteration at once: the close event waits for the server to answer the close.
  const abort = () => {
    socket.close();
    notify();
  };
  options.signal?.addEventListener("abort", abort, { once: true });

  try {
    while (true) {
      if (queue.length > 0) yield queue.shift()!;
      else if (failure) throw failure;
      else if (closed || options.signal?.aborted) return;
      else await new Promise<void>((resolve) => (wake = resolve));
    }
  } finally {
    options.signal?.removeEventListener("abort", abort);
    if (socket.readyState === socket.CONNECTING || socket.readyState === socket.OPEN)
      socket.close();
  }
}
