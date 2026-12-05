import type { z } from "zod";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * A well-known kind of value a parameter holds (`bundle/id`, `user/id`…), so a
 * consumer can offer the matching picker. `hidden` keeps the parameter out of
 * generated interfaces.
 */
export type KnownParam = "hidden" | `${string}/${string}`;

/**
 * Where a parameter travels:
 * - `path`: replaces `:name` in the endpoint path;
 * - `query`: one query-string entry, repeated for arrays;
 * - `body`: one field of the JSON body;
 * - `form`: one field of a multipart body (a `Blob`, a `{ name, content }` file, or an array of them);
 * - `json`: the whole JSON body, for an endpoint whose body is not an object (a list). At most one per endpoint.
 */
export type ParamLocation = "path" | "query" | "body" | "form" | "json";

/**
 * Neutral metadata on a parameter, shared by every entry point and read by
 * consumers such as the CLI generator or the toolbox.
 */
export interface ParamMetadata {
  /** A path parameter that can be resolved from a resource name (`light`, `sensor`…). */
  resource?: string;
  /** The value is a secret: read it from stdin, mask it in output. */
  secret?: true;
}

export interface ParamDefinition<Schema extends z.ZodType = z.ZodType> extends ParamMetadata {
  in: ParamLocation;
  schema: Schema;
  description: string;
  knownParam?: KnownParam;
  sample?: z.input<Schema> | (() => z.input<Schema>);
  /**
   * A `path` parameter that spans several segments (`state/buttonevent`): each
   * segment is encoded, the `/` between them are sent as they are.
   */
  multiSegment?: true;
}

export type ParamDefinitions = Record<string, ParamDefinition>;

export type ResponseDefinition =
  | { type: "json"; schema: z.ZodType }
  | { type: "blob" }
  | { type: "empty" };

/**
 * Neutral metadata on an endpoint, shared by every entry point and read by
 * consumers such as the CLI generator or the toolbox.
 */
export interface EndpointMetadata {
  /**
   * Changes or deletes something that cannot be restored: ask before calling.
   * Explicit on every endpoint, so a forgotten value cannot read as "safe".
   */
  destructive: boolean;
  /** How to show a result: the columns to print, in order. */
  display?: { columns: string[] };
  /** Kept out of generated interfaces (handled by a dedicated command or page). */
  internal?: true;
  /** The resource type of the events this endpoint's module emits on the gateway websocket. */
  events?: string;
}

export interface EndpointDefinition<
  Params extends ParamDefinitions = ParamDefinitions,
  Response extends ResponseDefinition = ResponseDefinition,
> extends EndpointMetadata {
  method: HttpMethod;
  /** Path from the client's base URL, with `:name` placeholders for path parameters. */
  path: string;
  description: string;
  category: string;
  params: Params;
  /**
   * A rule on the parameters as a whole, checked before the request after each
   * parameter is valid (for example "at least one field").
   */
  refine?: { check(params: ParamsOf<Params>): boolean; message: string };
  response: Response;
}

/**
 * The mark `defineEndpoint` puts on every endpoint. `Symbol.for`, so that two
 * copies of this package loaded side by side recognise each other's endpoints.
 */
const ENDPOINT = Symbol.for("@deconz-community/api-client/endpoint");

export function defineEndpoint<
  const Params extends ParamDefinitions,
  const Response extends ResponseDefinition,
>(definition: EndpointDefinition<Params, Response>): EndpointDefinition<Params, Response> {
  // The mark stays out of the type: it is checked only through `isEndpoint`.
  const marked = { ...definition, [ENDPOINT]: true };
  return marked;
}

/**
 * Whether `value` is an endpoint made by `defineEndpoint`, for code that walks
 * the modules of `/store` or `/gateway` (which also export schemas and helpers).
 * The mark is an enumerable symbol property: a spread copy keeps it, and
 * `Object.keys` and `JSON.stringify` do not show it, but `structuredClone`
 * drops it.
 */
export function isEndpoint(value: unknown): value is EndpointDefinition {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[ENDPOINT] === true
  );
}

type Simplify<T> = { [K in keyof T]: T[K] } & {};
type InputOf<P extends ParamDefinition> = z.input<P["schema"]>;
type OptionalKeys<P extends ParamDefinitions> = {
  [K in keyof P]: undefined extends InputOf<P[K]> ? K : never;
}[keyof P];

type ParamsOf<P extends ParamDefinitions> = Simplify<
  { [K in Exclude<keyof P, OptionalKeys<P>>]: InputOf<P[K]> } & {
    [K in OptionalKeys<P>]?: InputOf<P[K]>;
  }
>;

type ParamsIn<P extends ParamDefinitions, L extends ParamLocation> = {
  [K in keyof P as P[K]["in"] extends L ? K : never]: P[K];
};

/** The parameters accepted by `client.request(endpoint, params)`. */
export type EndpointParams<E extends EndpointDefinition> = ParamsOf<E["params"]>;

/** The parameters accepted by `client.url(endpoint, params)`: path and query only. */
export type EndpointUrlParams<E extends EndpointDefinition> = ParamsOf<
  ParamsIn<E["params"], "path" | "query">
>;

/**
 * What `client.request(endpoint, params)` resolves to. A `blob` response is a
 * `File` when the server names it (`Content-Disposition`), a plain `Blob` otherwise.
 */
export type EndpointResult<E extends EndpointDefinition> = E["response"] extends {
  type: "json";
  schema: infer Schema extends z.ZodType;
}
  ? z.output<Schema>
  : E["response"] extends { type: "blob" }
    ? Blob
    : void;
