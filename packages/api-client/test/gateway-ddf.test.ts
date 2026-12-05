/**
 * The `ddf` module and `uploadBundles`, against the fake plugin. Descriptors
 * are read from the fixture; bundles are built here, in the RIFF layout the
 * plugin checks.
 */
import { describe, expect, it } from "vite-plus/test";
import { ApiError, ddf, uploadBundles } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import { ddfBundle } from "./support/gateway/ddf-bundle.ts";

const sha256 = /^[0-9a-f]{64}$/;
const garbage = () => new Blob(["this is not a DDF bundle, only some text"]);

describe("ddf endpoints", () => {
  it("descriptors: the first page, then the page `next` points to", async () => {
    const { client, plugin } = fakeGateway();
    const first = await client.request(ddf.descriptors);
    expect(first).toEqual(plugin.get("/ddf/descriptors"));
    expect(first.next).toBeTypeOf("number");
    const second = await client.request(ddf.descriptors, { next: first.next });
    expect(second).toEqual(plugin.get(`/ddf/descriptors?next=${first.next}`));
  });

  it("uploadBundle: a valid bundle returns its hash", async () => {
    const { client } = fakeGateway();
    const result = await client.request(ddf.uploadBundle, {
      data: { name: "motion.ddb", content: ddfBundle({ product: "Motion" }) },
    });
    expect(result.id).toMatch(sha256);
  });

  it("uploadBundle: an invalid bundle is an ApiError coded invalid_ddf_bundle", async () => {
    const { client } = fakeGateway();
    const error = await client
      .request(ddf.uploadBundle, { data: { name: "broken.ddb", content: garbage() } })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "deconz", code: "invalid_ddf_bundle", status: 400 });
  });

  it("getBundle: the uploaded bundle, as a Blob", async () => {
    const { client } = fakeGateway();
    const content = ddfBundle({ product: "Motion" });
    const { id } = await client.request(ddf.uploadBundle, {
      data: { name: "motion.ddb", content },
    });
    const bundle = await client.request(ddf.getBundle, { hash: id });
    expect(bundle).toBeInstanceOf(Blob);
    expect(new Uint8Array(await bundle.arrayBuffer())).toEqual(
      new Uint8Array(await content.arrayBuffer()),
    );
  });

  it("getBundle: an unknown hash is resource_not_available", async () => {
    const { client } = fakeGateway();
    await expect(client.request(ddf.getBundle, { hash: "0".repeat(64) })).rejects.toMatchObject({
      kind: "deconz",
      code: "resource_not_available",
    });
  });
});

describe("uploadBundles", () => {
  it("returns one result per file, successes and failures mixed, without throwing", async () => {
    const { client } = fakeGateway();
    const { results } = await uploadBundles(client, [
      { name: "motion.ddb", content: ddfBundle({ product: "Motion" }) },
      { name: "broken.ddb", content: garbage() },
      { name: "keypad.ddb", content: ddfBundle({ product: "Keypad" }) },
    ]);
    expect(results).toEqual([
      { file: "motion.ddb", success: true, id: expect.stringMatching(sha256) },
      {
        file: "broken.ddb",
        success: false,
        error: { code: "invalid_ddf_bundle", message: expect.any(String) },
      },
      { file: "keypad.ddb", success: true, id: expect.stringMatching(sha256) },
    ]);
    expect(results[0]).not.toEqual(results[2]);
  });

  it("keeps earlier results when the gateway stops answering mid-way", async () => {
    let calls = 0;
    const { plugin } = fakeGateway();
    const { client } = fakeGateway({
      client: {
        fetch: (input, init) =>
          ++calls === 2 ? Promise.reject(new TypeError("fetch failed")) : plugin.fetch(input, init),
      },
    });
    const { results } = await uploadBundles(client, [
      { name: "motion.ddb", content: ddfBundle({ product: "Motion" }) },
      { name: "keypad.ddb", content: ddfBundle({ product: "Keypad" }) },
      { name: "plug.ddb", content: ddfBundle({ product: "Plug" }) },
    ]);
    expect(calls).toBe(2);
    expect(results).toEqual([
      { file: "motion.ddb", success: true, id: expect.stringMatching(sha256) },
      {
        file: "keypad.ddb",
        success: false,
        error: { code: "request_failed", message: expect.any(String) },
      },
      {
        file: "plug.ddb",
        success: false,
        error: { code: "not_sent", message: expect.any(String) },
      },
    ]);
  });

  it("still throws when the gateway cannot be reached", async () => {
    const { client } = fakeGateway({
      client: {
        fetch: () => Promise.reject(new TypeError("fetch failed")),
      },
    });
    await expect(
      uploadBundles(client, [{ name: "motion.ddb", content: ddfBundle({ product: "Motion" }) }]),
    ).rejects.toMatchObject({ kind: "network" });
  });
});
