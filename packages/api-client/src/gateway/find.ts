import type { z } from "zod";
import { ApiError } from "../core/error.js";
import { createGatewayClient, type GatewayClient, type GatewayClientOptions } from "./client.js";
import * as config from "./endpoints/config.js";
import type { basicConfigSchema, configSchema } from "./schemas.js";

export interface FindGatewayOptions extends Omit<GatewayClientOptions, "baseUrl"> {
  /** The addresses where the gateway may answer, tried in parallel (`http://192.168.1.10:80`…). */
  uris: string[];
  /** The bridge ID the gateway must have: a different gateway at that address is not it. */
  bridgeId?: string;
}

export interface FoundGateway {
  /** A client for the gateway, with the given options and the URI that answered. */
  client: GatewayClient;
  uri: string;
  bridgeId: string;
  /** What the gateway tells without an API key: name, versions, bridge ID. */
  basicConfig: z.output<typeof basicConfigSchema>;
}

/**
 * Where a gateway was looked for. None of these is an error: they are the
 * outcomes of a diagnosis.
 * - `ok`: the gateway answers and accepts the API key;
 * - `invalid_api_key`: the gateway answers, but the key is missing or refused;
 * - `bridge_id_mismatch`: only other gateways answer at those addresses;
 * - `config_failed`: the gateway answers without a key, but the call with the
 *   key fails otherwise (timeout, unreadable body…), with that `ApiError`;
 * - `unreachable`: no gateway answers.
 */
export type FindGatewayResult =
  | { code: "ok"; gateway: FoundGateway & { config: z.output<typeof configSchema> } }
  | { code: "invalid_api_key"; gateway: FoundGateway }
  | { code: "bridge_id_mismatch"; gateway: FoundGateway; expected: string }
  | { code: "config_failed"; gateway: FoundGateway; error: ApiError }
  | { code: "unreachable" };

const DEFAULT_TIMEOUT = 5000;

async function probe(uri: string, options: FindGatewayOptions): Promise<FoundGateway | undefined> {
  const { uris: _uris, bridgeId: _bridgeId, ...clientOptions } = options;
  const client = createGatewayClient({
    timeout: DEFAULT_TIMEOUT,
    onResponseMismatch: () => {},
    ...clientOptions,
    baseUrl: uri,
  });
  try {
    const basicConfig = await client.request(config.getBasic);
    if (typeof basicConfig?.bridgeid !== "string") return undefined;
    // The probe stays quiet; the found client reports mismatches as asked.
    client.setOptions({ onResponseMismatch: options.onResponseMismatch });
    return { client, uri, bridgeId: basicConfig.bridgeid, basicConfig };
  } catch {
    return undefined;
  }
}

/**
 * Looks for a gateway at several addresses: reads its bridge ID without an API
 * key (`GET /api/config`), then checks the key with an authenticated call.
 * The first address whose gateway has the expected bridge ID wins.
 */
export async function findGateway(options: FindGatewayOptions): Promise<FindGatewayResult> {
  const expected = options.bridgeId;
  const matches = (found: FoundGateway) => !expected || found.bridgeId === expected;

  const others: FoundGateway[] = [];
  const found = await new Promise<FoundGateway | undefined>((resolve) => {
    let pending = options.uris.length;
    if (pending === 0) resolve(undefined);
    for (const uri of options.uris) {
      void probe(uri, options).then((gateway) => {
        if (gateway && matches(gateway)) resolve(gateway);
        else if (gateway) others.push(gateway);
        if (--pending === 0) resolve(undefined);
      });
    }
  });

  if (!found) {
    const other = others[0];
    return other && expected
      ? { code: "bridge_id_mismatch", gateway: other, expected }
      : { code: "unreachable" };
  }
  if (!options.apiKey) return { code: "invalid_api_key", gateway: found };

  try {
    // With an unknown key, the plugin answers `/api/<key>/config` with the basic
    // configuration, which never has a whitelist.
    const settings = await found.client.request(config.get);
    if (!settings || typeof settings.whitelist !== "object") {
      return { code: "invalid_api_key", gateway: found };
    }
    return { code: "ok", gateway: { ...found, config: settings } };
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.kind === "deconz" &&
      error.code === "unauthorized_user"
    ) {
      return { code: "invalid_api_key", gateway: found };
    }
    if (error instanceof ApiError) return { code: "config_failed", gateway: found, error };
    throw error;
  }
}
