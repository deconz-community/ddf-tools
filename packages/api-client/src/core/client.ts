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
  /**
   * Turns a non-2xx response into an `ApiError`. A failure while reading the
   * body (abort, timeout, lost connection) becomes a `network` error.
   */
  toError(response: Response, context: { method: string; url: string }): Promise<ApiError>;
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

const ALL_LOCATIONS: ParamLocation[] = ["path", "query", "body", "form"];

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

function buildUrl(baseUrl: string, endpoint: EndpointDefinition, params: Record<string, unknown>) {
  const definitions = endpoint.params as ParamDefinitions;
  // A `:name` that is not a declared path parameter (a MAC in a raw path) stays as written.
  const path = endpoint.path.replace(/:([A-Za-z_]\w*)/g, (match, name: string) =>
    definitions[name]?.in === "path" ? encodeURIComponent(String(params[name])) : match,
  );
  const url = new URL(`${trimTrailingSlashes(baseUrl)}${path}`);
  for (const [name, param] of Object.entries(definitions)) {
    if (param.in !== "query") continue;
    const value = params[name];
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null) url.searchParams.append(name, String(item));
    }
  }
  return url.toString();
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
    const url = buildUrl(options.baseUrl, endpoint, values);
    const headers = new Headers();
    const body = buildBody(endpoint, values, headers);
    const { credentials } = hooks.prepare({ method, headers, options });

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

    if (!response.ok) {
      let error: ApiError;
      try {
        error = await hooks.toError(response, { method, url });
      } catch (cause) {
        throw networkError(cause);
      }
      throw error;
    }

    const kind = endpoint.response.type;
    if (kind === "empty") {
      await response.body?.cancel();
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
