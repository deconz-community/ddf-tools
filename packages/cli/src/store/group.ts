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
import { warnResponseMismatch } from "../core/output";
import { invocation, type EndpointGroup, type Invocation } from "../generator/group";
import { readStoreAccounts } from "./accounts";
import { bundleUploadCommand } from "./bundle-upload";
import { resolveStoreTarget, SIGN_IN_ADVICE } from "./target";
import { DEFAULT_STORE_URL } from "./url";

export function storeUrlOption() {
  return new Option(
    "-s, --store-url <url>",
    `The store to talk to (default: DDF_STORE_URL, then the default store account, then ${DEFAULT_STORE_URL})`,
  );
}

/** The hints after a failed store call. */
export const STORE_HINTS = {
  auth: `This needs a store account: ${SIGN_IN_ADVICE}.`,
  network:
    "Check the store URL (-s, --store-url or DDF_STORE_URL) and your connection, then retry.",
} satisfies ErrorHints;

/** Opens a store client that warns about responses that do not match their schema. */
export function openStoreClient(options: {
  baseUrl: string;
  token?: string;
  fetch: typeof globalThis.fetch;
  warn: (message: string) => void;
  /** Each difference with the schema in the warning. */
  verbose?: boolean;
}) {
  const { warn, verbose, ...rest } = options;
  return createStoreClient({
    ...rest,
    onResponseMismatch: warnResponseMismatch(warn, verbose),
  });
}

/** The store client of one run: `-s`, `DDF_STORE_URL`, then the default account; its token if known. */
async function connectStore({ option, env, fetch, warn, verbose, config }: Invocation) {
  const target = resolveStoreTarget({
    url: option<string>("storeUrl"),
    env,
    accounts: await readStoreAccounts(config),
  });
  return openStoreClient({ baseUrl: target.url, token: target.token, fetch, warn, verbose });
}

/**
 * `ddf-tools store`, generated from `@deconz-community/api-client/store`:
 * every endpoint that is not `internal`. `bundle upload` takes files, so a
 * hand-written command replaces it. The token is sent when one is known, and
 * never required before the call.
 */
export const storeGroup: EndpointGroup = {
  name: "store",
  description: "Explore and publish on a DDF store.",
  modules: { account, auth, avatar, bundle, health, token, user, uuid },
  options: () => [storeUrlOption()],
  connect: async (invocation) => {
    const client = await connectStore(invocation);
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
  commands: [
    {
      module: "bundle",
      create: (context) =>
        bundleUploadCommand(context, {
          connect: (command) => connectStore(invocation(command, context)),
          hints: STORE_HINTS,
        }),
    },
  ],
  fileName: (_endpoint, params) => `${String(params.id)}.ddb`,
  rawPathHelp:
    "relative to the store root, so include the /v1 prefix of the versioned API (GET /v1/bundles?vendor=IKEA); only /health has none.",
  hints: STORE_HINTS,
};
