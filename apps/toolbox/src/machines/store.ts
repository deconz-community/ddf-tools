import { assign, fromPromise, raise, sendTo, setup } from "xstate";
import { account, auth, bundle } from "@deconz-community/api-client/store";
import { toastError } from "~/lib/handleError";
import { createToolboxStoreClient, type StoreClient, type StoreAccount } from "~/lib/store-api";

/**
 * Store API used when nothing is configured. Only development builds fall back to a local
 * server; production builds must be given `VITE_STORE_API_URL` (or a URL in the settings),
 * otherwise the store stays offline instead of pointing users at `localhost`.
 */
export const defaultStoreApiUrl: string =
  import.meta.env.VITE_STORE_API_URL || (import.meta.env.DEV ? "http://localhost:3000" : "");

export interface StoreContext {
  storeApiUrl: string;
  /** Session-cookie client for every store call: bundles, account, tokens and avatar. */
  storeClient?: StoreClient;
  profile?: StoreAccount;
}

export const storeMachine = setup({
  types: {
    context: {} as StoreContext,
    input: {} as Partial<Pick<StoreContext, "storeApiUrl">>,
    events: {} as
      | {
          type: "LOGIN_WITH_PASSWORD";
          email: string;
          password: string;
        }
      | {
          type: "UPDATE_PROFILE";
          profile: StoreContext["profile"];
        }
      | {
          type: "LOGOUT";
        }
      | { type: "UPDATE_STORE_URL"; storeApiUrl: string }
      | {
          type: "REFRESH_PROFILE";
        },
  },

  actors: {
    fetchProfile: fromPromise(async ({ input }: { input: StoreClient }) => {
      return await input.request(account.get);
    }),

    connectStore: fromPromise<
      {
        isAuthenticated: boolean;
        storeClient: StoreClient;
        profile?: StoreAccount;
      },
      {
        storeApiUrl: string;
      }
    >(async ({ input }) => {
      if (!input.storeApiUrl) throw new Error("No store API URL is configured.");
      const storeClient = createToolboxStoreClient(input.storeApiUrl);
      await storeClient.request(bundle.search);
      let profile: StoreAccount | undefined;
      try {
        profile = await storeClient.request(account.get);
      } catch {
        profile = undefined;
      }

      return {
        storeClient,
        isAuthenticated: profile !== undefined,
        profile,
      };
    }),

    login: fromPromise<
      {
        success: boolean;
      },
      {
        storeClient: StoreClient;
        email: string;
        password: string;
      }
    >(async ({ input }) => {
      try {
        await input.storeClient.request(auth.login, {
          email: input.email,
          password: input.password,
        });
        toast.success("Logged in.");
      } catch (error) {
        await toastError(error);
        return { success: false };
      }
      return { success: true };
    }),

    logout: fromPromise<
      void,
      {
        storeClient: StoreClient;
      }
    >(async ({ input }) => {
      try {
        await input.storeClient.request(auth.logout);
        toast.info("Logged out.");
      } catch (error) {
        await toastError(error);
      }
    }),
  },

  actions: {
    updateProfile: assign(({ event }) => ({
      profile: "profile" in event ? event.profile : undefined,
    })),
  },
}).createMachine({
  id: "store",

  context: ({ input }) => ({
    storeApiUrl: input.storeApiUrl ?? defaultStoreApiUrl,
  }),

  states: {
    init: {
      after: {
        10: "connecting",
      },
    },

    connecting: {
      invoke: {
        input: ({ context }) => ({
          storeApiUrl: context.storeApiUrl,
        }),
        src: "connectStore",
        onError: {
          target: "offline",
          actions: assign({ storeClient: undefined, profile: undefined }),
        },
        onDone: [
          {
            target: "online.auth.connected",
            guard: ({ event }) => event.output.isAuthenticated === true,
            actions: assign(({ event }) => ({
              storeClient: event.output.storeClient,
              profile: event.output.profile,
            })),
          },
          {
            target: "online.auth.anonymous",
            actions: assign(({ event }) => ({
              storeClient: event.output.storeClient,
              profile: undefined,
            })),
          },
        ],
      },
    },

    online: {
      type: "parallel",
      states: {
        auth: {
          initial: "anonymous",
          states: {
            anonymous: {
              on: {
                LOGIN_WITH_PASSWORD: {
                  target: "connecting",
                },
              },
            },
            connecting: {
              invoke: {
                src: "login",
                input: ({ context, event }) => {
                  if (event.type !== "LOGIN_WITH_PASSWORD") throw new Error("Invalid event type");

                  return {
                    storeClient: context.storeClient!,
                    email: event.email,
                    password: event.password,
                  };
                },
                onDone: [
                  {
                    guard: ({ event }) => event.output.success === true,
                    target: "connected",
                  },
                  {
                    target: "anonymous",
                  },
                ],
              },
            },
            disconnecting: {
              invoke: {
                src: "logout",
                input: ({ context }) => ({ storeClient: context.storeClient! }),
                onDone: {
                  target: "anonymous",
                  actions: "updateProfile",
                },
              },
            },
            connected: {
              on: {
                LOGOUT: {
                  target: "disconnecting",
                },
                UPDATE_PROFILE: {
                  actions: "updateProfile",
                },
                REFRESH_PROFILE: {
                  target: "connected",
                  reenter: true,
                },
              },

              invoke: {
                input: ({ context }) => context.storeClient!,
                src: "fetchProfile",
                onDone: {
                  actions: raise(({ event }) => ({
                    type: "UPDATE_PROFILE",
                    profile: event.output,
                  })),
                },
                // A failed refresh (network error, blocked cookies) must not crash the machine:
                // stay connected so the user can still log out or retry.
                onError: {
                  actions: ({ event }) => {
                    void toastError(event.error);
                  },
                },
              },
            },
          },
        },
      },
    },

    offline: {},
  },

  initial: "init",

  on: {
    UPDATE_STORE_URL: {
      target: ".connecting",
      actions: [
        assign(({ event }) => ({ storeApiUrl: event.storeApiUrl })),
        sendTo(({ system }) => system.get("app"), { type: "SAVE_SETTINGS" }),
      ],
    },
  },
});
