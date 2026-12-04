import {
  alarmSystem,
  alarmSystemEventSchema,
  capabilities,
  config,
  createGatewayClient,
  ddf,
  device,
  group,
  groupEventSchema,
  info,
  light,
  lightEventSchema,
  resourcelink,
  rule,
  scene,
  schedule,
  sceneCalledEventSchema,
  sensor,
  sensorEventSchema,
  touchlink,
  userparameter,
  type EndpointDefinition,
  type GatewayClient,
} from "@deconz-community/api-client/gateway";
import type { z } from "zod";
import { GATEWAY_HINTS, gatewayOption } from "../auth/gateway";
import { invocation, type EndpointGroup, type Invocation } from "../generator/group";
import { ddfUploadCommand } from "./ddf-upload";
import { normalizeWebsocketUrl, readGatewayProfiles } from "./profiles";
import { resolveResourceId } from "./resolve";
import { requireGatewayTarget } from "./target";
import { gatewayWatchCommand } from "./watch";

/** The events each module's watch prints, by their `r`: a group's include its `scene-called`. */
const EVENT_SCHEMAS: Record<string, z.ZodType[]> = {
  lights: [lightEventSchema],
  sensors: [sensorEventSchema],
  groups: [groupEventSchema, sceneCalledEventSchema],
  alarmsystems: [alarmSystemEventSchema],
};

/**
 * The gateway client of one run: the profile `-g`, the environment or the
 * default profile chooses. Its websocket: `--websocket-url` >
 * `DDF_GATEWAY_WEBSOCKET_URL` > the profile's > deduced by the client.
 */
export async function connectGateway({ option, env, fetch, warn, config, WebSocket }: Invocation) {
  const target = requireGatewayTarget({
    profile: option<string>("gateway"),
    env,
    profiles: await readGatewayProfiles(config),
  });
  const flag = option<string>("websocketUrl");
  const websocketUrl = flag
    ? normalizeWebsocketUrl(flag, "--websocket-url")
    : env.DDF_GATEWAY_WEBSOCKET_URL
      ? normalizeWebsocketUrl(env.DDF_GATEWAY_WEBSOCKET_URL, "DDF_GATEWAY_WEBSOCKET_URL")
      : target.websocketUrl;
  return createGatewayClient({
    baseUrl: target.url,
    apiKey: target.apiKey,
    fetch,
    ...(websocketUrl ? { websocketUrl } : {}),
    ...(WebSocket ? { WebSocket } : {}),
    onResponseMismatch: ({ method, url, issues }) =>
      warn(
        `the response of ${method} ${url} does not match its schema (${issues.length} difference${issues.length === 1 ? "" : "s"}).`,
      ),
  });
}

/**
 * The list each resolvable resource is looked up in, and the module that lists
 * it. A `device` is designated by its uniqueid: it is not looked up.
 */
const LISTS: Record<
  string,
  {
    module: string;
    list: EndpointDefinition;
    params?: (params: Record<string, unknown>) => unknown;
  }
> = {
  light: { module: "light", list: light.list },
  sensor: { module: "sensor", list: sensor.list },
  group: { module: "group", list: group.list },
  scene: { module: "scene", list: scene.list, params: (params) => ({ gid: params.gid }) },
  rule: { module: "rule", list: rule.list },
  schedule: { module: "schedule", list: schedule.list },
  resourcelink: { module: "resourcelink", list: resourcelink.list },
  alarmsystem: { module: "alarm-system", list: alarmSystem.list },
};

type Request = (
  endpoint: EndpointDefinition,
  params: unknown,
  options?: { raw: boolean },
) => Promise<unknown>;

/**
 * `ddf-tools gateway` (`gw`), generated from `@deconz-community/api-client/gateway`:
 * one module per endpoint module of the client, every endpoint that is not `internal`.
 */
export const gatewayGroup: EndpointGroup = {
  name: "gateway",
  aliases: ["gw"],
  description: "Drive a deCONZ gateway: lights, sensors, groups, devices, DDFs…",
  modules: {
    config,
    light,
    sensor,
    group,
    scene,
    device,
    ddf,
    "alarm-system": alarmSystem,
    rule,
    schedule,
    resourcelink,
    touchlink,
    userparameter,
    capabilities,
    info,
  },
  options: () => [gatewayOption()],
  connect: async (invocation) => {
    const client: GatewayClient = await connectGateway(invocation);
    const request = client.request as unknown as Request;
    return {
      request: (endpoint, params, { raw }) => request(endpoint, params, { raw }),
      events: (options) => client.events(options),
      resolve: async (resource, value, { params, exact }) => {
        const known = LISTS[resource];
        if (!known) return value;
        const collection = await request(known.list, known.params?.(params) ?? {});
        return resolveResourceId(collection, value, { resource, module: known.module, exact });
      },
    };
  },
  commands: [
    {
      module: "ddf",
      replaces: "uploadBundle",
      create: (context) =>
        ddfUploadCommand(context, {
          connect: (command) => connectGateway(invocation(command, context)),
          hints: GATEWAY_HINTS,
        }),
    },
  ],
  watch: {
    // A scene belongs to its group: `group watch` shows the `scene-called` of the groups it follows.
    subject: (event, r) =>
      event.r === r && typeof event.id === "string"
        ? event.id
        : r === "groups" && event.e === "scene-called" && typeof event.gid === "string"
          ? event.gid
          : undefined,
    device: ["light", "sensor"],
    schemas: (r) => EVENT_SCHEMAS[r] ?? [],
    command: (context, addGroupOptions) =>
      addGroupOptions(
        gatewayWatchCommand(context, {
          connect: (command) => connectGateway(invocation(command, context)),
          hints: GATEWAY_HINTS,
        }),
      ),
  },
  rawPathHelp:
    "relative to the gateway's API, after /api/<key> which is added (GET /lights/3); a path starting with /api is sent as written.",
  hints: GATEWAY_HINTS,
};
