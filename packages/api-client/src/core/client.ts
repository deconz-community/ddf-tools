import { z } from "zod";
import type {
  EndpointDefinition,
  EndpointParams,
  EndpointResult,
  EndpointUrlParams,
  ParamDefinitions,
  ParamLocation,
} from "./endpoint.js";
import { ApiError } from "./error.js";
import { encodePathSegment } from "./path.js";

/** A response that does not match its endpoint's schema. The data is returned anyway. */
export interface ResponseMismatch {
  endpoint: EndpointDefinition;
  method: string;
  url: string;
  issues: z.core.$ZodIssue[];
  data: unknown;
}

export interface BaseClientOptions {
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  /** Milliseconds before a request is aborted with a `network` error coded `timeout`. */
  timeout?: number;
  /**
   * Called when a response does not match its endpoint's schema. The call still
   * succeeds with the received data. Defaults to a `console.warn`.
   */
  onResponseMismatch?: (mismatch: ResponseMismatch) => void;
}

export interface RequestOptions {
  signal?: AbortSignal;
  /** Overrides the client's `timeout` for this call. */
  timeout?: number;
  /** Extra headers for this call; they override the client's own. */
  headers?: HeadersInit;
  /**
   * Returns the body as received, without the entry point's normalization nor
   * schema check (errors still throw).
   */
  raw?: boolean;
}

/** What the transport knows about a call when it hands a response to its hooks. */
export interface ResponseContext {
  endpoint: EndpointDefinition;
  method: string;
  url: string;
  /** The endpoint's path with its parameters filled in, without the entry point's prefix. */
  path: string;
  status: number;
  raw: boolean;
}

export type RequestArgs<E extends EndpointDefinition> =
  {} extends EndpointParams<E>
    ? [params?: EndpointParams<E>, options?: RequestOptions]
    : [params: EndpointParams<E>, options?: RequestOptions];

export type UrlArgs<E extends EndpointDefinition> =
  {} extends EndpointUrlParams<E>
    ? [params?: EndpointUrlParams<E>]
    : [params: EndpointUrlParams<E>];

export interface ApiClient<Options extends BaseClientOptions> {
  /** Calls an endpoint. Throws an `ApiError` on any failure. */
  request<E extends EndpointDefinition>(
    endpoint: E,
    ...args: RequestArgs<E>
  ): Promise<EndpointResult<E>>;
  /** The URL of an endpoint, with its path and query parameters, without calling it. */
  url<E extends EndpointDefinition>(endpoint: E, ...args: UrlArgs<E>): string;
  /** Changes options in place; later calls use them. */
  setOptions(patch: Partial<Options>): void;
  readonly options: Readonly<Options>;
}

export interface TransportHooks<Options extends BaseClientOptions> {
  /** Adds the entry point's headers and credentials mode. */
  prepare(request: { method: string; headers: Headers; options: Options }): {
    credentials?: RequestInit["credentials"];
  };
  /** A path inserted between the base URL and the endpoint's path (the gateway's `/api/<key>`). */
  pathPrefix?(endpoint: EndpointDefinition, options: Options): string;
  /**
   * Turns a non-2xx response into an `ApiError`. A failure while reading the
   * body (abort, timeout, lost connection) becomes a `network` error.
   */
  toError(response: Response, context: ResponseContext): Promise<ApiError>;
  /**
   * Turns a 2xx JSON body into the call's result, before the schema check; it
   * may throw an `ApiError` (an error reported with a 200 status). On an `empty`
   * endpoint it sees the body when there is one, and its result is dropped.
   */
  transform?(data: unknown, context: ResponseContext): unknown;
}

const schemaCache = new WeakMap<EndpointDefinition, Map<string, z.ZodType>>();

function paramsSchema(endpoint: EndpointDefinition, locations: ParamLocation[]): z.ZodType {
  const key = locations.join(",");
  let cache = schemaCache.get(endpoint);
  if (!cache) schemaCache.set(endpoint, (cache = new Map()));
  let schema = cache.get(key);
  if (!schema) {
    const shape: Record<string, z.ZodType> = {};
    for (const [name, param] of Object.entries(endpoint.params as ParamDefinitions)) {
      if (locations.includes(param.in)) shape[name] = param.schema;
    }
    schema = z.strictObject(shape);
    cache.set(key, schema);
  }
  return schema;
}

const ALL_LOCATIONS: ParamLocation[] = ["path", "query", "body", "form", "json"];

function trimTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}

function validateParams(
  endpoint: EndpointDefinition,
  params: unknown,
  locations: ParamLocation[],
): Record<string, unknown> {
  const parsed = paramsSchema(endpoint, locations).safeParse(params ?? {});
  if (!parsed.success) {
    throw new ApiError({
      kind: "parse",
      code: "invalid_params",
      message: `Invalid parameters for ${endpoint.method} ${endpoint.path}: ${z.prettifyError(parsed.error)}`,
      details: parsed.error.issues,
      method: endpoint.method,
    });
  }
  const values = parsed.data as Record<string, unknown>;
  if (locations.length === ALL_LOCATIONS.length && endpoint.refine?.check(values) === false) {
    throw new ApiError({
      kind: "parse",
      code: "invalid_params",
      message: `Invalid parameters for ${endpoint.method} ${endpoint.path}: ${endpoint.refine.message}`,
      method: endpoint.method,
    });
  }
  return values;
}

function fillPath(endpoint: EndpointDefinition, params: Record<string, unknown>) {
  const definitions = endpoint.params as ParamDefinitions;
  // A `:name` that is not a declared path parameter (a MAC in a raw path) stays as written.
  return endpoint.path.replace(/:([A-Za-z_]\w*)/g, (match, name: string) => {
    const definition = definitions[name];
    if (definition?.in !== "path") return match;
    const value = String(params[name]);
    return definition.multiSegment
      ? value.split("/").map(encodePathSegment).join("/")
      : encodePathSegment(value);
  });
}

function buildUrl(
  baseUrl: string,
  prefix: string,
  endpoint: EndpointDefinition,
  params: Record<string, unknown>,
) {
  const definitions = endpoint.params as ParamDefinitions;
  const query: string[] = [];
  for (const [name, param] of Object.entries(definitions)) {
    if (param.in !== "query") continue;
    const value = params[name];
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === undefined || item === null) continue;
      query.push(`${encodePathSegment(name)}=${encodePathSegment(String(item))}`);
    }
  }
  const search = query.length > 0 ? `?${query.join("&")}` : "";
  return new URL(
    `${trimTrailingSlashes(baseUrl)}${prefix}${fillPath(endpoint, params)}${search}`,
  ).toString();
}

function buildBody(
  endpoint: EndpointDefinition,
  params: Record<string, unknown>,
  headers: Headers,
) {
  const definitions = Object.entries(endpoint.params as ParamDefinitions);
  if (definitions.some(([, param]) => param.in === "form")) {
    const form = new FormData();
    for (const [name, param] of definitions) {
      if (param.in !== "form") continue;
      const value = params[name];
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item instanceof Blob) form.append(name, item);
        else if (item && typeof item === "object" && "content" in item) {
          const file = item as { name: string; content: Blob };
          form.append(name, file.content, file.name);
        } else if (item !== undefined) form.append(name, String(item));
      }
    }
    return form;
  }
  const whole = definitions.find(([, param]) => param.in === "json");
  if (whole) {
    headers.set("Content-Type", "application/json");
    return JSON.stringify(params[whole[0]]);
  }
  if (definitions.some(([, param]) => param.in === "body")) {
    const body: Record<string, unknown> = {};
    for (const [name, param] of definitions) {
      if (param.in === "body" && params[name] !== undefined) body[name] = params[name];
    }
    headers.set("Content-Type", "application/json");
    return JSON.stringify(body);
  }
  return undefined;
}

/**
 * The file name of a `Content-Disposition` header (`filename*=UTF-8''…` first,
 * then `filename=`), without any directory part.
 */
function fileNameOf(header: string | null): string | undefined {
  if (!header) return undefined;
  let name: string | undefined;
  const extended = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (extended) {
    try {
      name = decodeURIComponent(extended[1]!.trim());
    } catch {
      name = undefined;
    }
  }
  name ??= /filename\s*=\s*(?:"([^"]*)"|([^;]+))/.exec(header)?.slice(1).find(Boolean)?.trim();
  const base = name?.split(/[/\\]/).pop();
  return base && base !== "." && base !== ".." ? base : undefined;
}

function warnMismatch(mismatch: ResponseMismatch) {
  console.warn(
    `[api-client] The response of ${mismatch.method} ${mismatch.url} does not match its schema.\n${z.prettifyError(new z.ZodError(mismatch.issues))}`,
  );
}

/** The transport shared by every entry point. */
export function createApiClient<Options extends BaseClientOptions>(
  initialOptions: Options,
  hooks: TransportHooks<Options>,
): ApiClient<Options> {
  let current: Options = { ...initialOptions };

  async function request(
    endpoint: EndpointDefinition,
    params?: unknown,
    requestOptions: RequestOptions = {},
  ): Promise<unknown> {
    const options = current;
    const values = validateParams(endpoint, params, ALL_LOCATIONS);
    const method = endpoint.method;
    const path = fillPath(endpoint, values);
    const url = buildUrl(
      options.baseUrl,
      hooks.pathPrefix?.(endpoint, options) ?? "",
      endpoint,
      values,
    );
    const headers = new Headers();
    const body = buildBody(endpoint, values, headers);
    const { credentials } = hooks.prepare({ method, headers, options });
    new Headers(requestOptions.headers).forEach((value, name) => headers.set(name, value));
    const raw = requestOptions.raw === true;

    const timeout = requestOptions.timeout ?? options.timeout;
    const timeoutSignal = timeout === undefined ? undefined : AbortSignal.timeout(timeout);
    const signals = [requestOptions.signal, timeoutSignal].filter(
      (signal): signal is AbortSignal => signal !== undefined,
    );
    const signal = signals.length > 0 ? AbortSignal.any(signals) : undefined;

    function networkError(cause: unknown): ApiError {
      if (timeoutSignal?.aborted) {
        return new ApiError({
          kind: "network",
          code: "timeout",
          message: `${method} ${url} timed out after ${timeout} ms.`,
          method,
          url,
          cause,
        });
      }
      if (requestOptions.signal?.aborted) {
        return new ApiError({
          kind: "network",
          code: "aborted",
          message: `${method} ${url} was aborted.`,
          method,
          url,
          cause,
        });
      }
      return new ApiError({
        kind: "network",
        message: `${method} ${url} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        method,
        url,
        cause,
      });
    }

    let response: Response;
    try {
      const fetcher = options.fetch ?? globalThis.fetch;
      response = await fetcher(url, { method, headers, body, credentials, signal });
    } catch (cause) {
      throw networkError(cause);
    }

    const context = { endpoint, method, url, path, status: response.status, raw };
    if (!response.ok) {
      let error: ApiError;
      try {
        error = await hooks.toError(response, context);
      } catch (cause) {
        throw networkError(cause);
      }
      throw error;
    }

    const kind = endpoint.response.type;
    if (kind === "empty") {
      if (!hooks.transform) {
        await response.body?.cancel();
        return undefined;
      }
      let text: string;
      try {
        text = await response.text();
      } catch (cause) {
        throw networkError(cause);
      }
      let data: unknown;
      try {
        data = text.trim() === "" ? undefined : JSON.parse(text);
      } catch {
        data = undefined;
      }
      if (data !== undefined) hooks.transform(data, context);
      return undefined;
    }
    if (kind === "blob") {
      let blob: Blob;
      try {
        blob = await response.blob();
      } catch (cause) {
        throw networkError(cause);
      }
      const name = fileNameOf(response.headers.get("content-disposition"));
      return name === undefined ? blob : new File([blob], name, { type: blob.type });
    }

    let text: string;
    try {
      text = await response.text();
    } catch (cause) {
      throw networkError(cause);
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (cause) {
      throw new ApiError({
        kind: "parse",
        code: "invalid_body",
        message: `${method} ${url} returned a body that is not valid JSON.`,
        status: response.status,
        details: text.slice(0, 500),
        method,
        url,
        cause,
      });
    }
    // The hook still runs on a raw call, to throw the errors a 2xx body reports.
    if (hooks.transform) data = hooks.transform(data, context);
    if (raw) return data;
    if (endpoint.response.type === "json") {
      const checked = endpoint.response.schema.safeParse(data);
      if (!checked.success) {
        (options.onResponseMismatch ?? warnMismatch)({
          endpoint,
          method,
          url,
          issues: checked.error.issues,
          data,
        });
      }
    }
    return data;
  }

  return {
    request: request as ApiClient<Options>["request"],
    url(endpoint: EndpointDefinition, params?: unknown) {
      return buildUrl(
        current.baseUrl,
        hooks.pathPrefix?.(endpoint, current) ?? "",
        endpoint,
        validateParams(endpoint, params, ["path", "query"]),
      );
    },
    setOptions(patch) {
      current = { ...current, ...patch };
    },
    get options() {
      return Object.freeze({ ...current });
    },
  } as ApiClient<Options>;
}
