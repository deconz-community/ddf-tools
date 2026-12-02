import { ApiError } from "@deconz-community/api-client/store";
import { describe, expect, it } from "vite-plus/test";
import {
  avatarUrl,
  createToolboxStoreClient,
  downloadStoreBundle,
  searchStoreBundles,
  storeBundleDownloadUrl,
  uploadStoreBundles,
} from "./store-api";

function recordingFetch(respond: (request: Request) => Response) {
  const requests: Request[] = [];
  const fetchImpl = (async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return respond(request);
  }) as typeof fetch;
  return { requests, fetchImpl };
}

describe("toolbox store API helpers", () => {
  it("searches through the typed client using snake_case query parameters", async () => {
    const { requests, fetchImpl } = recordingFetch(() =>
      Response.json({ items: [], total_count: 0, page: 2, limit: 5 }),
    );
    const client = createToolboxStoreClient("https://store.test/", fetchImpl);

    const result = await searchStoreBundles(client, {
      page: 2,
      limit: 5,
      product: "hue",
      hasKey: "abc",
      showDeprecated: true,
    });

    const url = new URL(requests[0]!.url);
    expect(url.pathname).toBe("/v1/bundles");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: "2",
      limit: "5",
      product: "hue",
      has_key: "abc",
      show_deprecated: "true",
    });
    expect(result.total_count).toBe(0);
  });

  it("downloads bundle bytes through the typed client", async () => {
    const bytes = new Uint8Array([0, 128, 255]);
    const { requests, fetchImpl } = recordingFetch(() => new Response(bytes));
    const client = createToolboxStoreClient("https://store.test/", fetchImpl);

    const blob = await downloadStoreBundle(client, "bundle-id");

    expect(new URL(requests[0]!.url).pathname).toBe("/v1/bundles/bundle-id/download");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  });

  it("builds the download and avatar links with the client, without a request", () => {
    const { requests, fetchImpl } = recordingFetch(() => new Response());
    const client = createToolboxStoreClient("https://store.test/", fetchImpl);

    expect(storeBundleDownloadUrl(client, "a/b")).toBe(
      "https://store.test/v1/bundles/a%2Fb/download",
    );
    expect(avatarUrl(client, "user-1")).toBe("https://store.test/v1/avatars/user-1");
    expect(requests).toHaveLength(0);
  });

  it("uploads multiple bundles with the session cookie", async () => {
    const { requests, fetchImpl } = recordingFetch(() =>
      Response.json({
        results: [{ file: "device.ddb", success: true, id: "hash" }],
      }),
    );
    const client = createToolboxStoreClient("https://store.test/", fetchImpl);

    const result = await uploadStoreBundles(
      client,
      [{ name: "device.ddb", content: new Blob(["bundle"]) }],
      "beta",
    );

    expect(new URL(requests[0]!.url).pathname).toBe("/v1/bundles");
    expect(requests[0]!.headers.get("x-store-request")).toBe("1");
    expect(requests[0]!.headers.get("authorization")).toBeNull();
    expect(requests[0]!.credentials).toBe("include");
    expect(new URL(requests[0]!.url).searchParams.get("state")).toBe("beta");
    expect((await requests[0]!.formData()).get("state")).toBeNull();
    expect(result.results).toEqual([{ file: "device.ddb", success: true, id: "hash" }]);
  });

  it("sends a Bearer token without cookies when one is given", async () => {
    const { requests, fetchImpl } = recordingFetch(() =>
      Response.json({ items: [], total_count: 0, page: 1, limit: 20 }),
    );
    const client = createToolboxStoreClient("https://store.test", fetchImpl, "ddf_secret");

    await searchStoreBundles(client, {});

    expect(requests[0]!.headers.get("authorization")).toBe("Bearer ddf_secret");
    expect(requests[0]!.credentials).toBe("omit");
  });

  it("turns a store error into an ApiError with its code", async () => {
    const { fetchImpl } = recordingFetch(() =>
      Response.json(
        { error: { code: "bundle_not_found", message: "Bundle not found." } },
        { status: 404 },
      ),
    );
    const client = createToolboxStoreClient("https://store.test", fetchImpl);

    const error = await downloadStoreBundle(client, "missing").catch((error: unknown) => error);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "store", code: "bundle_not_found", status: 404 });
  });
});
