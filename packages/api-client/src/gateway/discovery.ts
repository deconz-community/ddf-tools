import { z } from "zod";
import { createApiClient, type BaseClientOptions } from "../core/client.js";
import { defineEndpoint } from "../core/endpoint.js";
import { ApiError } from "../core/error.js";

/** The Phoscon discovery service, where gateways announce themselves. */
export const PHOSCON_DISCOVERY_URL = "https://phoscon.de/discover";

// The format of the deCONZ REST API documentation (Getting started › Discovery).
const phosconEntrySchema = z.looseObject({
  /** The bridge ID. */
  id: z.string(),
  internalipaddress: z.string(),
  /** The bridge ID again, not a MAC address. */
  macaddress: z.string().optional(),
  internalport: z.union([z.string().regex(/^\d+$/), z.number().int()]),
  name: z.string(),
  publicipaddress: z.string().optional(),
});

const discover = defineEndpoint({
  method: "GET",
  path: "",
  category: "Discovery",
  destructive: false,
  description: "List the gateways that announced themselves from the caller's public address.",
  params: {},
  response: { type: "json", schema: z.unknown() },
});

export interface PhosconGateway {
  bridgeId: string;
  name: string;
  internalIpAddress: string;
  internalPort: number;
  /** The gateway's REST API on the LAN: `http://<internal address>:<port>`. */
  url: string;
}

export interface DiscoverPhosconOptions extends Partial<
  Omit<BaseClientOptions, "onResponseMismatch">
> {
  signal?: AbortSignal;
}

/**
 * Asks the Phoscon discovery service which gateways run behind the caller's
 * public address. It is only a hint, to call on demand. A failure (a 502, a
 * body in another format) throws an `ApiError` rather than returning an empty
 * list.
 */
export async function discoverPhoscon(
  options: DiscoverPhosconOptions = {},
): Promise<PhosconGateway[]> {
  const { signal, ...clientOptions } = options;
  const client = createApiClient(
    { baseUrl: PHOSCON_DISCOVERY_URL, ...clientOptions },
    {
      prepare: () => ({ credentials: "omit" }),
      async toError(response, { method, url }) {
        const text = await response.text();
        return new ApiError({
          kind: "http",
          message:
            `${method} ${url} failed with HTTP ${response.status} ${response.statusText}`.trim(),
          status: response.status,
          details: text.slice(0, 500) || undefined,
          method,
          url,
        });
      },
    },
  );
  const body = await client.request(discover, {}, { signal });
  const parsed = z.array(phosconEntrySchema).safeParse(body);
  if (!parsed.success) {
    throw new ApiError({
      kind: "parse",
      code: "invalid_body",
      message: `${PHOSCON_DISCOVERY_URL} returned a body in an unknown format: ${z.prettifyError(parsed.error)}`,
      details: parsed.error.issues,
      method: "GET",
      url: PHOSCON_DISCOVERY_URL,
    });
  }
  return parsed.data.map((entry) => {
    const internalPort = Number(entry.internalport);
    return {
      bridgeId: entry.id,
      name: entry.name,
      internalIpAddress: entry.internalipaddress,
      internalPort,
      url: `http://${entry.internalipaddress}:${internalPort}`,
    };
  });
}
