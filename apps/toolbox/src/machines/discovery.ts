import { config, createGatewayClient, discoverPhoscon } from "@deconz-community/api-client/gateway";
import { produce } from "immer";
import type { ActorRef } from "xstate";
import { assertEvent, assign, fromPromise, setup } from "xstate";

export interface DiscoveryResult {
  id: string;
  name: string;
  version: string;
  uris: string[];
}

export interface DiscoveryContext {
  results: Map<string, DiscoveryResult>;
  /** The transport of the scan; the browser's by default. */
  fetch?: typeof globalThis.fetch;
}

interface FoundEvent {
  type: "GATEWAY_FOUND";
  uri: string;
  id: string;
  name: string;
  version: string;
}

export const discoveryMachine = setup({
  types: {
    context: {} as DiscoveryContext,
    input: {} as { fetch?: typeof globalThis.fetch } | undefined,
    events: {} as
      | {
          type: "START_SCAN";
          uris?: string | string[];
        }
      | {
          type: "STOP_SCAN";
        }
      | FoundEvent,
  },

  actors: {
    scanner: fromPromise(
      async ({
        input,
      }: {
        input: {
          uris: string | string[] | undefined;
          discoveryMachine: ActorRef<any, FoundEvent>;
          fetch?: typeof globalThis.fetch;
        };
      }) => {
        const fetchOption = input.fetch ? { fetch: input.fetch } : {};
        const guesses = [
          "http://localhost",
          "http://localhost:443",
          "http://localhost:8080",
          "http://homeassistant.local:40850",
          "http://core-deconz.local.hass.io:40850",
        ];

        const uris = input.uris ? (Array.isArray(input.uris) ? input.uris : [input.uris]) : [];

        uris.forEach((uri) => {
          if (!guesses.includes(uri)) guesses.push(uri);
        });

        try {
          for (const gateway of await discoverPhoscon(fetchOption)) {
            if (!guesses.includes(gateway.url)) guesses.push(gateway.url);
          }
        } catch (error) {
          console.error(error);
        }

        await Promise.allSettled(
          guesses.map(async (uri) => {
            const client = createGatewayClient({
              baseUrl: uri,
              timeout: 1500,
              onResponseMismatch: () => {},
              ...fetchOption,
            });

            const basicConfig = await client.request(config.getBasic);

            input.discoveryMachine.send({
              type: "GATEWAY_FOUND",
              id: basicConfig.bridgeid,
              name: basicConfig.name,
              version: basicConfig.swversion,
              uri,
            });
          }),
        );

        toast.success("Scan complete", {
          description: `Found ${input.discoveryMachine.getSnapshot().context.results.size} gateways.`,
        });
      },
    ),
  },
  actions: {
    cleanupResults: assign({
      results: new Map(),
    }),
  },
}).createMachine({
  id: "discovery",

  context: ({ input }): DiscoveryContext => ({
    results: new Map(),
    fetch: input?.fetch,
  }),

  initial: "idle",

  states: {
    idle: {
      on: {
        START_SCAN: {
          target: "scanning",
          actions: "cleanupResults",
        },
      },
    },

    scanning: {
      invoke: {
        src: "scanner",
        input: ({ event, self, context }) => {
          assertEvent(event, "START_SCAN");
          return {
            uris: event.uris,
            discoveryMachine: self,
            fetch: context.fetch,
          };
        },
        onDone: "idle",
      },

      on: {
        STOP_SCAN: "idle",
        GATEWAY_FOUND: {
          actions: assign({
            results: ({ context, event }) =>
              produce(context.results, (draft) => {
                const { id, name, version, uri } = event;
                if (draft.has(id)) {
                  const result = draft.get(id)!;
                  result.name = name;
                  result.uris.push(uri);
                } else {
                  draft.set(id, { id, name, version, uris: [uri] });
                }
              }),
          }),
        },
      },
    },
  },
});
