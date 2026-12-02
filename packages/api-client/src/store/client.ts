import { createApiClient, type ApiClient, type BaseClientOptions } from "../core/client.js";
import { ApiError } from "../core/error.js";

export interface StoreClientOptions extends BaseClientOptions {
  /** The store's root URL, without `/v1` (for example `https://ddf.cryonet.io`). */
  baseUrl: string;
  /**
   * A store token, sent as `Authorization: Bearer`. Without it the client relies
   * on the browser's session cookie (the toolbox).
   */
  token?: string;
}

export type StoreClient = ApiClient<StoreClientOptions>;

/** A client for every endpoint of a DDF store. */
export function createStoreClient(options: StoreClientOptions): StoreClient {
  return createApiClient(options, {
    prepare({ method, headers, options }) {
      // The store rejects cookie-authenticated writes without this header (CSRF).
      if (method !== "GET") headers.set("X-Store-Request", "1");
      if (options.token) {
        headers.set("Authorization", `Bearer ${options.token}`);
        return { credentials: "omit" };
      }
      return { credentials: "include" };
    },
    async toError(response, { method, url }) {
      const text = await response.text().catch(() => "");
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
      const error =
        body && typeof body === "object" && "error" in body
          ? (body as { error?: { code?: unknown; message?: unknown; details?: unknown } }).error
          : undefined;
      if (error && typeof error.code === "string") {
        return new ApiError({
          kind: "store",
          code: error.code,
          message: typeof error.message === "string" ? error.message : response.statusText,
          status: response.status,
          details: error.details,
          method,
          url,
        });
      }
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
  });
}
