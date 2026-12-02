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
import type { EndpointGroup } from "../generator/group";
import { resolveStoreUrl } from "./url";

export function storeUrlOption() {
  return new Option(
    "-s, --store-url <url>",
    "The store to talk to (default: DDF_STORE_URL, then https://ddf.cryonet.io)",
  );
}

/**
 * Endpoints this release generates commands for: anonymous JSON reads.
 * Writes, `account` and `bundle download` need confirmation, secrets and file
 * output first (#173).
 */
function anonymousRead(endpoint: EndpointDefinition, name: { module: string }) {
  return (
    endpoint.method === "GET" && endpoint.response.type === "json" && name.module !== "account"
  );
}

/** `ddf-tools store`, generated from `@deconz-community/api-client/store`. */
export const storeGroup: EndpointGroup = {
  name: "store",
  description: "Explore and publish on a DDF store.",
  modules: { account, auth, avatar, bundle, health, token, user, uuid },
  options: () => [storeUrlOption()],
  include: anonymousRead,
  connect: ({ option, env, fetch, warn }) => {
    const client = createStoreClient({
      baseUrl: resolveStoreUrl(option<string>("storeUrl"), env),
      fetch,
      onResponseMismatch: ({ method, url, issues }) =>
        warn(
          `the response of ${method} ${url} does not match its schema (${issues.length} difference${issues.length === 1 ? "" : "s"}).`,
        ),
    });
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
  rawPathHelp:
    "relative to the store root, so include the /v1 prefix of the versioned API (GET /v1/bundles?vendor=IKEA); only /health has none.",
  hints: {
    auth: "This needs a store account: sign in with `ddf-tools auth login --store`, or set DDF_STORE_TOKEN.",
    network:
      "Check the store URL (-s, --store-url or DDF_STORE_URL) and your connection, then retry.",
  },
};
