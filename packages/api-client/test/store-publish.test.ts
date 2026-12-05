import { createECDH } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { decode, encode, sign } from "../../bundler/index.js";
import {
  account,
  auth,
  bundle,
  createStoreClient,
  token,
  uploadBundles,
  uuid,
  type StoreUploadErrorCode,
} from "../src/store/index.js";
import { browserFetch, inMemoryStore, recordingFetch, storeUrl } from "./support/store.js";

const fixture = readFileSync(
  resolve(import.meta.dirname, "../../bundler/test/ddb/starkvind_air_purifier.ddb"),
);

function keyPair(fill: number) {
  const privateKey = new Uint8Array(32).fill(fill);
  const ecdh = createECDH("secp256k1");
  ecdh.setPrivateKey(privateKey);
  return {
    privateKey,
    privateKeyHex: Buffer.from(privateKey).toString("hex"),
    publicKey: ecdh.getPublicKey("hex", "compressed"),
  };
}

async function signedBundle(ddfUuid: string, privateKey: Uint8Array) {
  const decoded = await decode(new Blob([fixture]));
  const ddfc = decoded.data.files.find((file) => file.type === "DDFC");
  if (!ddfc) throw new Error("The fixture has no DDFC file");
  ddfc.data = JSON.stringify({ ...JSON.parse(ddfc.data), uuid: ddfUuid }, null, 2);
  decoded.generateDESC();
  return sign(encode(decoded), [{ key: privateKey }]);
}

const uploaderKeys = keyPair(7);
const betaKeys = keyPair(11);
const deprecatedKeys = keyPair(12);

/** A store with one uploader account, signed in through a session, then used with a store token. */
async function storeWithUploader() {
  const store = inMemoryStore({
    systemSigningKeys: {
      beta: { publicKey: betaKeys.publicKey, privateKey: betaKeys.privateKeyHex },
      deprecated: { publicKey: deprecatedKeys.publicKey, privateKey: deprecatedKeys.privateKeyHex },
    },
  });
  const session = createStoreClient({ baseUrl: storeUrl, fetch: browserFetch(store.app) });
  const credentials = { email: "uploader@example.com", password: "A secure Passw0rd!" };
  const { user } = await session.request(auth.register, { ...credentials, username: "Uploader" });
  await session.request(auth.login, credentials);
  await session.request(account.update, {
    public_key: uploaderKeys.publicKey,
    private_key: uploaderKeys.privateKeyHex,
  });
  const { secret } = await session.request(token.create, { name: "tests" });
  await session.request(auth.logout);
  const client = createStoreClient({ baseUrl: storeUrl, token: secret, fetch: store.fetch });
  const makeContributor = () =>
    store.client.prepare("UPDATE users SET is_contributor = 1 WHERE id = ?").run(user.id);
  return { ...store, client, makeContributor };
}

describe("store publishing endpoints", () => {
  it("generates DDF UUIDs owned by the account", async () => {
    const { client } = await storeWithUploader();

    const generated = await client.request(uuid.generate, { count: 2 });

    expect(generated.uuids).toHaveLength(2);
    expect(Date.parse(generated.expire_at)).toBeGreaterThan(Date.now());
  });

  it("uploads bundles with one result per file, and reports a duplicate by its code", async () => {
    const { client } = await storeWithUploader();
    const [ddfUuid] = (await client.request(uuid.generate, { count: 1 })).uuids;
    const file = await signedBundle(ddfUuid!, uploaderKeys.privateKey);

    const first = await uploadBundles(client, [
      { name: "starkvind.ddb", content: file },
      { name: "broken.ddb", content: new Blob(["not a bundle"]) },
    ]);
    const second = await uploadBundles(client, [{ name: "again.ddb", content: file }]);

    expect(first.results).toEqual([
      { file: "starkvind.ddb", success: true, id: expect.any(String) },
      {
        file: "broken.ddb",
        success: false,
        error: { code: "invalid_bundle", message: expect.any(String) },
      },
    ]);
    expect(second.results).toEqual([
      {
        file: "again.ddb",
        success: false,
        error: { code: "bundle_hash_already_exists", message: expect.any(String) },
      },
    ]);
    const uploaded = first.results[0]!;
    expect(
      uploaded.success && (await client.request(bundle.get, { id: uploaded.id })),
    ).toMatchObject({ ddf_uuid: ddfUuid });
    expectTypeOf<
      Extract<(typeof second.results)[number], { success: false }>["error"]["code"]
    >().toEqualTypeOf<StoreUploadErrorCode | "request_failed" | "not_sent">();
  });

  it("signs a bundle as beta, then deprecates it and clears the deprecation", async () => {
    const { client, makeContributor } = await storeWithUploader();
    const [ddfUuid] = (await client.request(uuid.generate, { count: 1 })).uuids;
    const { results } = await uploadBundles(client, [
      { name: "starkvind.ddb", content: await signedBundle(ddfUuid!, uploaderKeys.privateKey) },
    ]);
    const id = results[0]!.success ? results[0]!.id : "";

    await expect(client.request(bundle.sign, { id, state: "beta" })).rejects.toMatchObject({
      kind: "store",
      status: 403,
      code: "contributor_required",
    });
    makeContributor();
    const signed = await client.request(bundle.sign, { id, state: "beta" });
    const deprecated = await client.request(bundle.deprecate, {
      id,
      message: "Replaced by a newer DDF.",
    });
    const cleared = await client.request(bundle.deprecate, { id, message: null });

    expect(signed).toMatchObject({ success: true, state: "beta" });
    expect(signed.signatures).toContainEqual({ key: betaKeys.publicKey, type: "system" });
    expect(deprecated.deprecation_message).toBe("Replaced by a newer DDF.");
    expect(cleared.deprecation_message).toBeNull();
  });

  it("uploads at the requested bundle state", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json({ results: [] }));
    const client = createStoreClient({ baseUrl: storeUrl, token: "store-token", fetch });

    await uploadBundles(client, [{ name: "one.ddb", content: new Blob(["bundle"]) }], "beta");
    await uploadBundles(client, [{ name: "two.ddb", content: new Blob(["bundle"]) }]);

    expect(new URL(requests[0]!.url).searchParams.get("state")).toBe("beta");
    expect(new URL(requests[1]!.url).searchParams.get("state")).toBe("alpha");
  });

  it("sends batches of 100 files", async () => {
    const { requests, fetch } = recordingFetch(async (request) => {
      const form = await request.formData();
      return Response.json({
        results: form
          .getAll("files")
          .map((file) => ({ file: (file as File).name, success: true, id: "bundle" })),
      });
    });
    const client = createStoreClient({ baseUrl: storeUrl, token: "store-token", fetch });

    const { results } = await uploadBundles(
      client,
      Array.from({ length: 201 }, (_, index) => ({
        name: `bundle-${index}.ddb`,
        content: new Blob(["bundle"]),
      })),
    );

    expect(requests).toHaveLength(3);
    expect(results).toHaveLength(201);
    expect(results[200]!.file).toBe("bundle-200.ddb");
  });

  it("keeps the results of sent batches when a later request fails", async () => {
    let call = 0;
    const { fetch } = recordingFetch(async (request) => {
      if (++call === 2) throw new TypeError("fetch failed");
      const form = await request.formData();
      return Response.json({
        results: form
          .getAll("files")
          .map((file) => ({ file: (file as File).name, success: true, id: "bundle" })),
      });
    });
    const client = createStoreClient({ baseUrl: storeUrl, token: "store-token", fetch });

    const { results } = await uploadBundles(
      client,
      Array.from({ length: 201 }, (_, index) => ({
        name: `bundle-${index}.ddb`,
        content: new Blob(["bundle"]),
      })),
    );

    expect(call).toBe(2);
    expect(results).toHaveLength(201);
    expect(results[99]).toEqual({ file: "bundle-99.ddb", success: true, id: "bundle" });
    expect(results[100]).toEqual({
      file: "bundle-100.ddb",
      success: false,
      error: { code: "request_failed", message: expect.any(String) },
    });
    expect(results[200]).toEqual({
      file: "bundle-200.ddb",
      success: false,
      error: { code: "not_sent", message: expect.any(String) },
    });
  });

  it("throws when the first request fails, as nothing was uploaded", async () => {
    const { fetch } = recordingFetch(() => {
      throw new TypeError("fetch failed");
    });
    const client = createStoreClient({ baseUrl: storeUrl, token: "store-token", fetch });

    await expect(
      uploadBundles(client, [{ name: "one.ddb", content: new Blob(["bundle"]) }]),
    ).rejects.toMatchObject({ kind: "network" });
  });

  it("returns no result and sends nothing for an empty list", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json({ results: [] }));
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    expect(await uploadBundles(client, [])).toEqual({ results: [] });
    expect(requests).toHaveLength(0);
  });
});
