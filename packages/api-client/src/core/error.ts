/**
 * Where a failure comes from:
 * - `network`: the request never got a response (unreachable host, timeout, abort);
 * - `http`: a non-2xx response the API did not describe;
 * - `deconz`: an error reported by a deCONZ gateway;
 * - `store`: an error reported by a DDF store (`{ error: { code, message } }`);
 * - `parse`: parameters rejected before sending, or a body that could not be read.
 */
export type ApiErrorKind = "network" | "http" | "deconz" | "store" | "parse";

export interface ApiErrorInit {
  kind: ApiErrorKind;
  message: string;
  /** A stable machine-readable code: the store's error code, `timeout`, `invalid_params`… */
  code?: string;
  /** The HTTP status, when a response was received. */
  status?: number;
  details?: unknown;
  /**
   * The changes a gateway applied before reporting an error in the same
   * response (a partial success), normalized like a successful result.
   */
  partial?: unknown;
  method?: string;
  url?: string;
  cause?: unknown;
}

/** The only error thrown by `@deconz-community/api-client` (ADR 0001). */
export class ApiError extends Error {
  override readonly name = "ApiError";
  readonly kind: ApiErrorKind;
  readonly code: string | undefined;
  readonly status: number | undefined;
  readonly details: unknown;
  readonly partial: unknown;
  readonly method: string | undefined;
  readonly url: string | undefined;

  constructor(init: ApiErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.kind = init.kind;
    this.code = init.code;
    this.status = init.status;
    this.details = init.details;
    this.partial = init.partial;
    this.method = init.method;
    this.url = init.url;
  }
}
