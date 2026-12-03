import {
  createApiClient,
  type ApiClient,
  type BaseClientOptions,
  type RequestArgs,
  type RequestOptions,
} from "../core/client.js";
import type { EndpointDefinition, EndpointParams } from "../core/endpoint.js";
import { ApiError } from "../core/error.js";
import { gatewayError, interpretBody } from "./errors.js";
import { openEvents, type EventsOptions, type GatewayEventMessage } from "./events.js";

/** The `Accept` header the client sends by default: the plugin's API version 1.1. */
export const DEFAULT_ACCEPT = "application/vnd.ddel.v1.1";

export interface GatewayClientOptions extends BaseClientOptions {
  /** The gateway's root URL, without `/api` (for example `http://192.168.1.10:80`). */
  baseUrl: string;
  /** Sent in the path (`/api/<key>/…`) of every endpoint that needs it. */
  apiKey?: string;
  /** The `Accept` header, which selects the plugin's API version. Defaults to `DEFAULT_ACCEPT`. */
  accept?: string;
  /**
   * The websocket URL of `events()`. Without it, the client deduces it from
   * `baseUrl` and the ports of the gateway's configuration.
   */
  websocketUrl?: string;
  /** The `WebSocket` class of `events()`. Defaults to the global one. */
  WebSocket?: typeof globalThis.WebSocket;
}

export interface GatewayRequest {
  /**
   * Calls an endpoint. Throws an `ApiError` on any failure, including errors a
   * gateway reports with a 200 status and partial successes.
   */
  <E extends EndpointDefinition>(
    endpoint: E,
    params: EndpointParams<E> | undefined,
    options: RequestOptions & { raw: true },
  ): Promise<unknown>;
  <E extends EndpointDefinition>(
    endpoint: E,
    ...args: RequestArgs<E>
  ): Promise<import("../core/endpoint.js").EndpointResult<E>>;
}

export interface GatewayClient extends Omit<ApiClient<GatewayClientOptions>, "request"> {
  request: GatewayRequest;
  /**
   * The gateway's websocket events, until the connection closes. Each message
   * is checked against the event schema: `{ valid: true, event }`, or
   * `{ valid: false, raw }` for a message it does not recognize. There is no
   * reconnection.
   */
  events(options?: EventsOptions): AsyncIterable<GatewayEventMessage>;
}

/** Endpoints whose path starts with `/api` are called as written, without the API key. */
function isKeyless(endpoint: EndpointDefinition) {
  return endpoint.path === "/api" || endpoint.path.startsWith("/api/");
}

/** A client for the REST API and the websocket of a deCONZ gateway. */
export function createGatewayClient(options: GatewayClientOptions): GatewayClient {
  const client = createApiClient(options, {
    prepare({ headers, options }) {
      headers.set("Accept", options.accept ?? DEFAULT_ACCEPT);
      return {};
    },
    pathPrefix(endpoint, options) {
      if (isKeyless(endpoint)) return "";
      if (!options.apiKey) {
        throw new ApiError({
          kind: "parse",
          code: "missing_api_key",
          message: `${endpoint.method} ${endpoint.path} needs an API key.`,
          method: endpoint.method,
        });
      }
      return `/api/${encodeURIComponent(options.apiKey)}`;
    },
    toError: (response, context) => gatewayError(response, context),
    transform: (data, context) => interpretBody(data, context),
  });

  const gateway: GatewayClient = {
    request: client.request as GatewayRequest,
    url: client.url,
    setOptions: client.setOptions,
    get options() {
      return client.options;
    },
    events: (eventOptions) => openEvents(gateway, eventOptions),
  };
  return gateway;
}
