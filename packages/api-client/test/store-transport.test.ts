import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import { defineEndpoint } from "../src/core/endpoint.js";
import {
  ApiError,
  account,
  bundle,
  createStoreClient,
  type ResponseMismatch,
  uuid,
} from "../src/store/index.js";
import { recordingFetch, storeUrl } from "./support/store.js";

const detail = {
  id: "bundle-one",
  ddf_uuid: "uuid",
  vendor: "IKEA",
  product: "Starkvind",
  version_deconz: "2.28.0",
  info: null,
  user_created: null,
  source_last_modified: "2024-01-01T00:00:00.000Z",
  content_hash: "hash",
  deprecation_message: null,
  device_identifiers: [],
  signatures: [],
  content_size: 5,
  file_count: 1,
};

/** A fetch that never answers until its signal aborts. */
const hangingFetch = ((_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
  })) as typeof fetch;

describe("store client transport", () => {
  it("throws a network ApiError when the store cannot be reached", async () => {
    const client = createStoreClient({
      baseUrl: storeUrl,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });

    const error = await client.request(bundle.get, { id: "one" }).catch((caught) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      kind: "network",
      method: "GET",
      url: `${storeUrl}/v1/bundles/one`,
    });
    expect(error.cause).toBeInstanceOf(TypeError);
  });

  it("throws a network ApiError coded timeout when the store is too slow", async () => {
    const client = createStoreClient({ baseUrl: storeUrl, fetch: hangingFetch, timeout: 20 });

    await expect(client.request(bundle.get, { id: "one" })).rejects.toMatchObject({
      kind: "network",
      code: "timeout",
    });
    await expect(client.request(bundle.get, { id: "one" }, { timeout: 10 })).rejects.toMatchObject({
      code: "timeout",
    });
  });

  it("throws a network ApiError coded aborted when the caller aborts", async () => {
    const client = createStoreClient({ baseUrl: storeUrl, fetch: hangingFetch });
    const controller = new AbortController();

    const pending = client.request(bundle.get, { id: "one" }, { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ kind: "network", code: "aborted" });
  });

  it("throws a parse ApiError when a success body is not JSON", async () => {
    const { fetch } = recordingFetch(() => new Response("<html>proxy</html>", { status: 200 }));
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    await expect(client.request(bundle.get, { id: "one" })).rejects.toMatchObject({
      kind: "parse",
      code: "invalid_body",
      status: 200,
    });
  });

  it("throws an http ApiError for an error the store did not describe", async () => {
    const { fetch } = recordingFetch(
      () => new Response("Bad gateway", { status: 502, statusText: "Bad Gateway" }),
    );
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    const error = await client.request(bundle.get, { id: "one" }).catch((caught) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "http", status: 502, code: undefined });
  });

  it("throws a store ApiError with the store's code, message and details", async () => {
    const { fetch } = recordingFetch(() =>
      Response.json(
        {
          error: {
            code: "validation_error",
            message: "Invalid query",
            details: [{ path: ["page"] }],
          },
        },
        { status: 422 },
      ),
    );
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    await expect(client.request(bundle.search)).rejects.toMatchObject({
      kind: "store",
      status: 422,
      code: "validation_error",
      message: "Invalid query",
      details: [{ path: ["page"] }],
    });
  });

  it("refuses invalid parameters before any request", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json(detail));
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    const invalid = [
      client.request(bundle.search, { page: 0 }),
      client.request(bundle.get, { id: "" }),
      // @ts-expect-error unknown parameters are refused
      client.request(bundle.get, { id: "one", extra: true }),
      // @ts-expect-error a required parameter is missing
      client.request(bundle.deprecate, { id: "one" }),
      client.request(bundle.deprecate, { id: "one", message: "short" }),
    ];

    for (const pending of invalid) {
      await expect(pending).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    }
    expect(() => client.url(bundle.download, { id: "" })).toThrow(ApiError);
    expect(requests).toHaveLength(0);
  });

  it("accepts a response that does not match its schema and reports it", async () => {
    const drifted = { ...detail, vendor: 42, added_by_a_newer_store: true };
    const { fetch } = recordingFetch(() => Response.json(drifted));
    const mismatches: ResponseMismatch[] = [];
    const client = createStoreClient({
      baseUrl: storeUrl,
      fetch,
      onResponseMismatch: (mismatch) => mismatches.push(mismatch),
    });

    const result = await client.request(bundle.get, { id: "one" });

    expect(result).toEqual(drifted);
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]).toMatchObject({
      endpoint: bundle.get,
      method: "GET",
      url: `${storeUrl}/v1/bundles/one`,
      data: drifted,
    });
    expect(mismatches[0]!.issues[0]!.path).toEqual(["vendor"]);
  });

  it("keeps unknown fields of a matching response and reports nothing", async () => {
    const extended = { ...detail, added_by_a_newer_store: true };
    const { fetch } = recordingFetch(() => Response.json(extended));
    const onResponseMismatch = vi.fn();
    const client = createStoreClient({ baseUrl: storeUrl, fetch, onResponseMismatch });

    expect(await client.request(bundle.get, { id: "one" })).toEqual(extended);
    expect(onResponseMismatch).not.toHaveBeenCalled();
  });

  it("warns on the console when no mismatch handler is set", async () => {
    const { fetch } = recordingFetch(() => Response.json({ ...detail, vendor: 42 }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    await client.request(bundle.get, { id: "one" });

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toContain("GET http://store.test/v1/bundles/one");
    warn.mockRestore();
  });

  it("changes options in place and exposes them read-only", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json({}));
    const client = createStoreClient({ baseUrl: storeUrl, fetch, onResponseMismatch: () => {} });

    client.setOptions({ token: "ddf_new", baseUrl: "https://other.example" });
    await client.request(account.get);

    expect(requests[0]!.url).toBe("https://other.example/v1/me");
    expect(requests[0]!.headers.get("authorization")).toBe("Bearer ddf_new");
    expect(client.options).toMatchObject({ baseUrl: "https://other.example", token: "ddf_new" });
    expect(() => {
      // @ts-expect-error options are read-only
      client.options.token = "changed";
    }).toThrow(TypeError);
    expect(client.options.token).toBe("ddf_new");
  });

  it("builds URLs from path and query parameters only", () => {
    const client = createStoreClient({ baseUrl: storeUrl });

    expect(client.url(bundle.sign, { id: "one" })).toBe(`${storeUrl}/v1/bundles/one/signatures`);
    expect(client.url(uuid.generate)).toBe(`${storeUrl}/v1/ddf-uuids`);
    // @ts-expect-error body parameters do not belong in a URL
    expect(() => client.url(bundle.sign, { id: "one", state: "beta" })).toThrow(ApiError);
  });

  it("keeps a `:name` path segment that is not a declared parameter", () => {
    const client = createStoreClient({ baseUrl: storeUrl });
    const literal = defineEndpoint({
      method: "GET",
      path: "/devices/00:aa:bb/:id",
      category: "Test",
      destructive: false,
      description: "A path with colons that are not parameters.",
      params: { id: { in: "path", schema: z.string(), description: "An id." } },
      response: { type: "empty" },
    });

    expect(client.url(literal, { id: "x" })).toBe(`${storeUrl}/devices/00:aa:bb/x`);
  });

  it("refuses an account update that changes nothing, before any request", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json({}));
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    await expect(client.request(account.update)).rejects.toMatchObject({
      kind: "parse",
      code: "invalid_params",
    });
    await expect(client.request(account.update, { username: undefined })).rejects.toMatchObject({
      code: "invalid_params",
    });
    expect(requests).toHaveLength(0);
  });

  it("throws a network ApiError coded aborted when the caller aborts while an error body streams", async () => {
    const controller = new AbortController();
    const client = createStoreClient({
      baseUrl: storeUrl,
      fetch: async (_input, init) => {
        const body = new ReadableStream({
          start(stream) {
            stream.enqueue(new TextEncoder().encode('{"error":'));
            init?.signal?.addEventListener("abort", () => stream.error(init.signal!.reason));
          },
        });
        queueMicrotask(() => controller.abort());
        return new Response(body, { status: 401 });
      },
    });

    await expect(
      client.request(account.get, undefined, { signal: controller.signal }),
    ).rejects.toMatchObject({ kind: "network", code: "aborted" });
  });

  it("sends GET requests without the CSRF header", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json(detail));
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    await client.request(bundle.get, { id: "one" });

    expect(requests[0]!.headers.get("x-store-request")).toBeNull();
  });
});
