import {
  account,
  auth,
  avatar,
  bundle,
  createStoreClient,
  health,
  token,
  user,
  uuid,
  type EndpointDefinition,
} from "@deconz-community/api-client/store";
import { Option } from "commander";
import type { ErrorHints } from "../core/errors";
import type { EndpointGroup } from "../generator/group";
import { readStoreAccounts } from "./accounts";
import { resolveStoreTarget } from "./target";
import { DEFAULT_STORE_URL } from "./url";

export function storeUrlOption() {
  return new Option(
    "-s, --store-url <url>",
    `The store to talk to (default: DDF_STORE_URL, then the default store account, then ${DEFAULT_STORE_URL})`,
  );
}

/** The hints after a failed store call. */
export const STORE_HINTS = {
  auth: "This needs a store account: sign in with `ddf-tools auth login --store`, or set DDF_STORE_TOKEN.",
  network:
    "Check the store URL (-s, --store-url or DDF_STORE_URL) and your connection, then retry.",
} satisfies ErrorHints;

/** Opens a store client that warns about responses that do not match their schema. */
export function openStoreClient(options: {
  baseUrl: string;
  token?: string;
  fetch: typeof globalThis.fetch;
  warn: (message: string) => void;
}) {
  const { warn, ...rest } = options;
  return createStoreClient({
    ...rest,
    onResponseMismatch: ({ method, url, issues }) =>
      warn(
        `the response of ${method} ${url} does not match its schema (${issues.length} difference${issues.length === 1 ? "" : "s"}).`,
      ),
  });
}

/**
 * `ddf-tools store`, generated from `@deconz-community/api-client/store`:
 * every endpoint that is not `internal`, except `bundle upload`, which takes
 * files and gets a hand-written command (#174). The token is sent when one is
 * known, and never required before the call.
 */
export const storeGroup: EndpointGroup = {
  name: "store",
  description: "Explore and publish on a DDF store.",
  modules: { account, auth, avatar, bundle, health, token, user, uuid },
  options: () => [storeUrlOption()],
  connect: async ({ option, env, fetch, warn, config }) => {
    const target = resolveStoreTarget({
      url: option<string>("storeUrl"),
      env,
      accounts: await readStoreAccounts(config),
    });
    const client = openStoreClient({ baseUrl: target.url, token: target.token, fetch, warn });
    return {
      // `--raw` changes nothing here: the store client returns the response
      // as received, with no normalization to skip.
      request: (endpoint, params) =>
        (client.request as (endpoint: EndpointDefinition, params: unknown) => Promise<unknown>)(
          endpoint,
          params,
        ),
    };
  },
  fileName: (_endpoint, params) => `${String(params.id)}.ddb`,
  rawPathHelp:
    "relative to the store root, so include the /v1 prefix of the versioned API (GET /v1/bundles?vendor=IKEA); only /health has none.",
  hints: STORE_HINTS,
};
