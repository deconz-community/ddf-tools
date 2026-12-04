import type {
  EndpointDefinition,
  EndpointParams,
  EndpointResult,
  FindGatewayResult,
  GatewayClient,
} from "@deconz-community/api-client/gateway";
import type { ActorRef, AnyEventObject } from "xstate";

import type { GatewayCredentials } from "./app";
import {
  config as configEndpoints,
  ddf,
  device,
  findGateway,
  gatewayEventSchema,
} from "@deconz-community/api-client/gateway";

import { produce } from "immer";
import {
  assertEvent,
  assign,
  enqueueActions,
  fromCallback,
  fromPromise,
  raise,
  sendTo,
  setup,
} from "xstate";

export type GatewayConfig = EndpointResult<typeof configEndpoints.get>;
export type GatewayDevice = EndpointResult<typeof device.get>;
export type BundleDescriptor = Exclude<EndpointResult<typeof ddf.descriptors>[string], number>;

export interface GatewayContext {
  credentials: GatewayCredentials;
  /** The transport of every client the machine creates; the browser's by default. */
  fetch?: typeof globalThis.fetch;
  gateway?: GatewayClient;
  config?: GatewayConfig;
  devices: Map<string, GatewayDevice>;
  bundles: Map<string, BundleDescriptor>;
}

export type AnyGatewayEvent =
  | GatewayEvent
  | WebsocketEvent
  | RefreshEvent
  | UpdateEvent
  | RequestEvent;

export type GatewayEvent =
  | {
      type: "CONNECT" | "DISCONNECT";
    }
  | {
      type: "UPDATE_CREDENTIALS";
      data: GatewayCredentials;
    };

export type WebsocketEvent =
  | {
      type: "WEBSOCKET_CONNECT";
      uri: string;
    }
  | {
      type: "WEBSOCKET_ERROR";
    };

export type RefreshEvent = {
  type: "REFRESH_CONFIG" | "REFRESH_DEVICES" | "REFRESH_BUNDLES";
} & {
  manual?: boolean;
};

export interface UpdateEvent {
  type: "UPDATE_BUNDLES";
  method: "set" | "delete" | "replace";
  data: Map<string, BundleDescriptor>;
}

/** A call of one `/gateway` endpoint, answered through `onDone` or `onError`. */
export interface RequestEvent {
  type: "REQUEST";
  endpoint: EndpointDefinition;
  params?: unknown;
  onDone?: (result: unknown) => void;
  /** Receives the `ApiError` the client threw. */
  onError?: (error: unknown) => void;
}

export function gatewayRequest<E extends EndpointDefinition>(
  endpoint: E,
  params: EndpointParams<E> | undefined,
  onDone?: (result: EndpointResult<E>) => void,
  onError?: (error: unknown) => void,
): RequestEvent {
  return {
    type: "REQUEST",
    endpoint,
    params,
    onDone: onDone as RequestEvent["onDone"],
    onError,
  };
}

/** Every page of the bundle descriptors, keyed by bundle hash. */
async function fetchBundleDescriptors(gateway: GatewayClient) {
  const bundles = new Map<string, BundleDescriptor>();
  let next: number | undefined;
  do {
    const page = await gateway.request(ddf.descriptors, next === undefined ? {} : { next });
    for (const [hash, descriptor] of Object.entries(page)) {
      if (hash !== "next" && typeof descriptor === "object") bundles.set(hash, descriptor);
    }
    next = page.next;
  } while (next !== undefined);
  return bundles;
}

/** Endpoints after which the machine reads the bundle list again. */
const changesBundles = new Set<EndpointDefinition>([ddf.uploadBundle]);

export const gatewayMachine = setup({
  types: {
    context: {} as GatewayContext,
    events: {} as AnyGatewayEvent,
    input: {} as {
      credentials: GatewayCredentials;
      fetch?: typeof globalThis.fetch;
    },
  },

  actors: {
    connectToGateway: fromPromise<
      FindGatewayResult,
      {
        uris: string[];
        apiKey: string;
        bridgeId: string;
        fetch?: typeof globalThis.fetch;
      }
    >(({ input }) =>
      findGateway({
        uris: input.uris,
        apiKey: input.apiKey,
        bridgeId: input.bridgeId,
        ...(input.fetch ? { fetch: input.fetch } : {}),
      }),
    ),

    // #region connectToGatewayWebsocket
    connectToGatewayWebsocket: fromCallback<
      AnyEventObject,
      {
        gatewayID: string;
        uri: string;
        gateway: ActorRef<any, any>;
      }
    >(({ sendBack, input, system }) => {
      const scope = effectScope(true);

      scope.run(() => {
        const { data } = useWebSocket(input.uri, {
          autoReconnect: {
            retries: 3,
            delay: 1000,
            onFailed() {
              sendBack({ type: "WEBSOCKET_ERROR" });
            },
          },
        });

        watchImmediate(data, (data: unknown) => {
          if (typeof data !== "string") return;

          const raw = JSON.parse(data);

          const message = gatewayEventSchema.safeParse(raw);

          if (!message.success) {
            if (system.get("app")?.getSnapshot()?.context?.settings?.developerMode) {
              toast.error("Cant parse websocket message", {
                duration: 3000,
              });
            }
            return console.error("Cant parse websocket message", raw, message.error);
          }

          const event = message.data;
          switch (event.e) {
            case "added": {
              // TODO: Remplace with the ADD_DEVICE event
              sendBack({ type: "REFRESH_DEVICES" });

              const resource =
                event.r === "sensors"
                  ? event.sensor
                  : event.r === "lights"
                    ? event.light
                    : undefined;
              const description = typeof resource === "object" ? resource.name : undefined;

              if (typeof description === "string") {
                toast.info("Device added", { description });
              }
              break;
            }
            case "deleted": {
              // TODO: Remplace with the REMOVE_DEVICE event
              sendBack({ type: "REFRESH_DEVICES" });
              break;
            }
          }
        });
      });

      return () => scope.stop();
    }),
    // #endregion

    // #region fetchConfig
    fetchConfig: fromPromise<GatewayConfig, { gateway: GatewayClient }>(({ input }) =>
      input.gateway.request(configEndpoints.get),
    ),
    // #endregion

    // #region fetchBundles
    fetchBundles: fromPromise<
      GatewayContext["bundles"],
      {
        gateway: GatewayClient;
        manual?: boolean;
      }
    >(async ({ input }) => {
      const bundles = await fetchBundleDescriptors(input.gateway);

      if (input.manual) {
        toast.info("Bundle list updated", {
          description: `${bundles.size} bundles found`,
        });
      }

      return bundles;
    }),
    // #endregion

    // #region fetchDevices
    fetchDevices: fromPromise<
      GatewayContext["devices"],
      {
        gateway: GatewayClient;
        manual?: boolean;
      }
    >(async ({ input }) => {
      const { gateway } = input;
      const devices = new Map<string, GatewayDevice>();

      for (const uniqueid of await gateway.request(device.list)) {
        try {
          devices.set(uniqueid, await gateway.request(device.get, { uniqueid }));
        } catch (error) {
          console.error(error);
        }
      }

      if (input.manual) {
        toast.info("Device list updated", {
          description: `${devices.size} devices found`,
        });
      }

      return devices;
    }),
    // #endregion

    // #region doRequest
    doRequest: fromPromise<
      void,
      {
        gateway: GatewayClient;
        request: RequestEvent;
        parent: ActorRef<any, AnyGatewayEvent>;
      }
    >(async ({ input }) => {
      const { gateway, request, parent } = input;
      let result: unknown;
      try {
        result = await gateway.request(
          request.endpoint,
          request.params as EndpointParams<EndpointDefinition>,
        );
      } catch (error) {
        request.onError?.(error);
        return;
      }
      // The client has no hooks: the machine keeps its own state up to date.
      if (changesBundles.has(request.endpoint)) parent.send({ type: "REFRESH_BUNDLES" });
      request.onDone?.(result);
    }),
    // #endregion
  },

  actions: {
    cleanupGatewayData: assign({
      devices: new Map(),
      config: undefined,
      bundles: new Map(),
    }),

    spawnRequest: enqueueActions(({ enqueue, context, event, self }) => {
      assertEvent(event, "REQUEST");
      enqueue.spawnChild("doRequest", {
        input: { gateway: context.gateway!, request: event, parent: self },
      });
    }),
  },
}).createMachine({
  id: "gateway",

  context: ({ input }) => ({
    credentials: input.credentials,
    fetch: input.fetch,
    gateway: undefined,
    devices: new Map(),
    config: undefined,
    bundles: new Map(),
  }),

  initial: "init",

  states: {
    init: {
      after: {
        500: "connecting",
      },
    },

    connecting: {
      invoke: {
        src: "connectToGateway",
        input: ({ context }) => ({
          uris: context.credentials.URIs.api,
          apiKey: context.credentials.apiKey,
          bridgeId: context.credentials.id,
          fetch: context.fetch,
        }),
        onDone: [
          {
            target: "online",
            guard: ({ event }) => event.output.code === "ok",
            actions: enqueueActions(({ enqueue, event }) => {
              const result = event.output;
              if (result.code !== "ok") throw new Error("Invalid state");

              enqueue.assign({ gateway: result.gateway.client });

              enqueue.raise({ type: "REFRESH_DEVICES" });

              const websocketURI = new URL(result.gateway.uri);
              websocketURI.protocol = "ws:";
              websocketURI.port = String(result.gateway.config.websocketport ?? 443);
              enqueue.raise({ type: "WEBSOCKET_CONNECT", uri: websocketURI.toString() });
            }),
          },
          {
            target: "offline.error.unreachable",
            guard: ({ event }) => event.output.code === "unreachable",
          },
          {
            target: "offline.error.bridgeIdMismatch",
            guard: ({ event }) => event.output.code === "bridge_id_mismatch",
          },
          {
            target: "offline.error.invalidApiKey",
            guard: ({ event }) => event.output.code === "invalid_api_key",
            actions: assign({
              gateway: ({ event }) =>
                event.output.code === "invalid_api_key" ? event.output.gateway.client : undefined,
            }),
          },
          {
            target: "offline.error",
          },
        ],
        onError: "offline.error",
      },
    },

    online: {
      type: "parallel",
      entry: ["cleanupGatewayData"],
      exit: ["cleanupGatewayData"],

      on: {
        DISCONNECT: "offline.disabled",
        REQUEST: { actions: "spawnRequest" },
        UPDATE_BUNDLES: {
          actions: assign({
            bundles: ({ event, context }) =>
              event.method === "replace"
                ? event.data
                : produce(context.bundles, (draft) => {
                    switch (event.method) {
                      case "set":
                        for (const [key, value] of event.data) draft.set(key, value);
                        break;
                      case "delete":
                        for (const key of event.data.keys()) draft.delete(key);
                        break;
                    }
                  }),
          }),
        },
      },

      states: {
        // #region config state
        config: {
          initial: "init",
          states: {
            init: {
              after: {
                50: "pooling",
              },
            },
            idle: {
              on: {
                REFRESH_CONFIG: "pooling",
              },
              after: {
                [60 * 1000]: "pooling",
              },
            },

            pooling: {
              invoke: {
                src: "fetchConfig",
                input: ({ context }) => ({ gateway: context.gateway! }),
                onDone: {
                  target: "idle",
                  actions: enqueueActions(({ enqueue, event, context }) => {
                    const config = event.output;

                    // Save new config
                    enqueue.assign({ config });

                    // Update the name of the gateway if it changed
                    if (config.name !== undefined && config.name !== context.credentials.name) {
                      enqueue.raise({
                        type: "UPDATE_CREDENTIALS",
                        data: {
                          ...context.credentials,
                          name: config.name,
                        },
                      });
                    }
                  }),
                },
                onError: {
                  target: "idle",
                  actions: ({ event }) => {
                    console.error(event.error);
                    toast.warning("Something went wrong when refreshing config");
                  },
                },
              },
            },
          },
        },
        // #endregion

        // #region devices state
        devices: {
          initial: "init",

          states: {
            init: {
              after: {
                100: "pooling",
              },
            },
            idle: {
              on: {
                REFRESH_DEVICES: "pooling",
              },
              after: {
                [60 * 1000]: "pooling",
              },
            },

            pooling: {
              invoke: {
                src: "fetchDevices",
                input: ({ context, event }) => ({
                  gateway: context.gateway!,
                  manual: event.type === "REFRESH_DEVICES" ? event.manual : false,
                }),
                onDone: {
                  target: "idle",
                  actions: assign({ devices: ({ event }) => event.output }),
                },
                onError: {
                  target: "idle",
                  actions: ({ event }) => {
                    toast.error("Failed to fetch devices");
                    console.error(event.error);
                  },
                },
              },
            },
          },

          exit: assign({ devices: new Map() }),
        },
        // #endregion

        // #region websocket state
        websocket: {
          initial: "disabled",
          states: {
            running: {
              invoke: {
                input: ({ event, context, self }) => {
                  assertEvent(event, "WEBSOCKET_CONNECT");
                  return {
                    gatewayID: context.credentials.id,
                    gateway: self,
                    uri: event.uri,
                  };
                },
                src: "connectToGatewayWebsocket",
              },
              on: {
                WEBSOCKET_ERROR: "error",
              },
            },
            disabled: {
              on: {
                WEBSOCKET_CONNECT: "running",
              },
            },
            error: {},
          },
        },
        // #endregion

        // #region bundles state
        bundles: {
          initial: "idle",
          states: {
            idle: {
              on: {
                REFRESH_BUNDLES: "fetching",
              },
            },
            fetching: {
              on: {
                // A change during a read (a second upload…): read again from the start.
                REFRESH_BUNDLES: { target: "fetching", reenter: true },
              },
              invoke: {
                input: ({ context, event }) => ({
                  gateway: context.gateway!,
                  manual: event.type === "REFRESH_BUNDLES" ? event.manual : false,
                }),
                src: "fetchBundles",
                onDone: {
                  target: "idle",
                  actions: raise(({ event }) => ({
                    type: "UPDATE_BUNDLES",
                    method: "replace",
                    data: event.output,
                  })),
                },
                onError: {
                  target: "idle",
                  actions: ({ event }) => {
                    toast.error("Failed to fetch bundles");
                    console.error(event.error);
                  },
                },
              },
            },
          },
        },
        // #endregion
      },
    },

    offline: {
      initial: "disabled",
      on: {
        CONNECT: "connecting",
      },
      states: {
        disabled: {},
        error: {
          initial: "unknown",
          on: {
            DISCONNECT: "disabled",
          },
          states: {
            unreachable: {},
            bridgeIdMismatch: {},
            invalidApiKey: {
              on: {
                // Calls without an API key (the explorer's public routes) still work.
                REQUEST: { actions: "spawnRequest" },
              },
            },
            unknown: {},
          },
        },
      },
    },
  },

  on: {
    UPDATE_CREDENTIALS: {
      target: ".init",
      actions: [
        assign({ credentials: ({ event }) => event.data }),
        sendTo(({ system }) => system.get("app"), { type: "SAVE_SETTINGS" }),
      ],
    },
  },
});
