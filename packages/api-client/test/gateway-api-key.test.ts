import { describe, expect, it } from "vite-plus/test";
import { createApiKey, light } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";

const devicetype = "ddf-tools#test-host";

describe("createApiKey", () => {
  it("is refused with link_button_not_pressed (403) while the gateway is locked", async () => {
    const { client } = fakeGateway({ client: { apiKey: undefined } });
    await expect(createApiKey(client, { devicetype })).rejects.toMatchObject({
      kind: "deconz",
      code: "link_button_not_pressed",
      status: 403,
    });
  });

  it("returns a key once the gateway is unlocked, and the key works", async () => {
    const { client, unlock } = fakeGateway({ client: { apiKey: undefined } });
    unlock();
    const apiKey = await createApiKey(client, { devicetype });
    expect(apiKey).toMatch(/^\w{10,}$/);

    client.setOptions({ apiKey });
    await expect(client.request(light.list)).resolves.toBeTypeOf("object");
  });

  it("returns a key with the admin password, sent as Basic delight:<password>", async () => {
    const { client } = fakeGateway({ client: { apiKey: undefined }, keys: { password: "s3cret" } });
    const apiKey = await createApiKey(client, { devicetype, password: "s3cret" });
    client.setOptions({ apiKey });
    await expect(client.request(light.list)).resolves.toBeTypeOf("object");
  });

  it("is refused with a wrong password", async () => {
    const { client } = fakeGateway({ client: { apiKey: undefined }, keys: { password: "s3cret" } });
    await expect(createApiKey(client, { devicetype, password: "wrong" })).rejects.toMatchObject({
      kind: "deconz",
      code: "link_button_not_pressed",
      status: 403,
    });
  });

  it("returns a key with the install code, answering the gateway's challenge", async () => {
    const installCode = "0123456789ABCDEF0123456789ABCDEF";
    const { client } = fakeGateway({ client: { apiKey: undefined }, keys: { installCode } });
    await expect(createApiKey(client, { devicetype, installCode })).resolves.toMatch(/^\w{10,}$/);
    await expect(
      createApiKey(client, { devicetype, installCode: "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF" }),
    ).rejects.toMatchObject({ kind: "deconz", code: "unauthorized_user" });
  });

  it("leaves the client's options untouched", async () => {
    const { client, unlock } = fakeGateway({ client: { apiKey: undefined } });
    unlock();
    await createApiKey(client, { devicetype });
    expect(client.options.apiKey).toBeUndefined();
  });
});
