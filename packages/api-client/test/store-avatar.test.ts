import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { auth, avatar, createStoreClient } from "../src/store/index.js";
import { browserFetch, inMemoryStore, storeUrl } from "./support/store.js";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function png(size: number) {
  const data = new Uint8Array(33);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(data.buffer);
  view.setUint32(16, size);
  view.setUint32(20, size);
  return data;
}

describe("store avatar endpoints", () => {
  it("uploads an avatar, serves it at a public URL and deletes it", async () => {
    const avatarPath = mkdtempSync(join(tmpdir(), "api-client-avatars-"));
    directories.push(avatarPath);
    const { app, fetch } = inMemoryStore({ avatarPath });
    const session = createStoreClient({ baseUrl: storeUrl, fetch: browserFetch(app) });
    const credentials = { email: "avatar@example.com", password: "A secure Passw0rd!" };
    const { user } = await session.request(auth.register, { ...credentials, username: "Avatar" });
    await session.request(auth.login, credentials);
    const image = png(128);

    const uploaded = await session.request(avatar.upload, {
      file: new Blob([image], { type: "image/png" }),
    });

    expect(uploaded).toEqual({ id: user.id, content_type: "image/png" });
    const visitor = createStoreClient({ baseUrl: storeUrl, fetch });
    expect(visitor.url(avatar.get, { id: user.id })).toBe(`${storeUrl}/v1/avatars/${user.id}`);
    const served = await visitor.request(avatar.get, { id: user.id });
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(image);

    await session.request(avatar.delete);
    await expect(visitor.request(avatar.get, { id: user.id })).rejects.toMatchObject({
      kind: "store",
      status: 404,
      code: "avatar_not_found",
    });
  });
});
