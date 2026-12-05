/**
 * The `touchlink`, `userparameter`, `capabilities` and `info` modules and the
 * keyless backup upload, against the fake plugin. Ids and values are read from
 * the fixture.
 */
import { describe, expect, it } from "vite-plus/test";
import { capabilities, config, info, touchlink, userparameter } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import type { FakePlugin } from "./support/gateway/fake-plugin.ts";

function scannedId(plugin: FakePlugin) {
  const [id] = Object.keys((plugin.get("/touchlink/scan") as { result: object }).result);
  if (!id) throw new Error("The fixture has no touchlink scan result.");
  return id;
}

describe("touchlink endpoints", () => {
  it("scan and getScan: starts a scan, then reads its results", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    await expect(client.request(touchlink.scan)).resolves.toBeUndefined();
    const results = await client.request(touchlink.getScan);
    expect(results.result).toEqual((plugin.get("/touchlink/scan") as { result: object }).result);
    expect(results.scanstate).toBe("scanning");
    expect(mismatches).toEqual([]);
  });

  it.each([
    ["identify", touchlink.identify],
    ["reset", touchlink.reset],
  ] as const)("%s: acts on a scanned device", async (_name, endpoint) => {
    const { client, plugin } = fakeGateway();
    await expect(client.request(endpoint, { id: scannedId(plugin) })).resolves.toBeUndefined();
  });

  it("identify: an id the last scan did not find is an http 404", async () => {
    const { client } = fakeGateway();
    await expect(client.request(touchlink.identify, { id: "999" })).rejects.toMatchObject({
      kind: "http",
      status: 404,
    });
  });
});

describe("userparameter endpoints", () => {
  it("list and get: the stored parameters, as JSON text", async () => {
    const { client, plugin } = fakeGateway();
    const stored = plugin.get("/userparameter") as Record<string, string>;
    const [key] = Object.keys(stored);
    expect(await client.request(userparameter.list)).toEqual(stored);
    expect(await client.request(userparameter.get, { key: key! })).toEqual({
      [key!]: stored[key!],
    });
  });

  it("create: stores a value under a new numeric key", async () => {
    const { client } = fakeGateway();
    const { id } = await client.request(userparameter.create, { value: { theme: "light" } });
    expect(await client.request(userparameter.get, { key: id })).toEqual({
      [id]: '{"theme":"light"}',
    });
  });

  it("createNamed: stores a value under a key, and refuses an existing one", async () => {
    const { client } = fakeGateway();
    await client.request(userparameter.createNamed, { key: "layout", value: [1, 2] });
    expect(await client.request(userparameter.get, { key: "layout" })).toEqual({ layout: "[1,2]" });
    await expect(
      client.request(userparameter.createNamed, { key: "layout", value: [3] }),
    ).rejects.toMatchObject({ kind: "deconz", code: "duplicate_exist" });
  });

  it("update and delete: replace a value, then remove it", async () => {
    const { client, plugin } = fakeGateway();
    const [key] = Object.keys(plugin.get("/userparameter") as object);
    await client.request(userparameter.update, { key: key!, value: "changed" });
    expect(await client.request(userparameter.get, { key: key! })).toEqual({
      [key!]: '"changed"',
    });
    await client.request(userparameter.delete, { key: key! });
    expect(plugin.get("/userparameter")).not.toHaveProperty(key!);
  });

  it("get: a missing key is an error", async () => {
    const { client } = fakeGateway();
    await expect(client.request(userparameter.get, { key: "missing" })).rejects.toMatchObject({
      kind: "deconz",
      status: 404,
    });
  });
});

describe("capabilities and info endpoints", () => {
  it("capabilities.get: the gateway's limits", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    expect(await client.request(capabilities.get)).toEqual(plugin.get("/capabilities"));
    expect(mismatches).toEqual([]);
  });

  it("info.timezones: the time zones the gateway knows", async () => {
    const { client, plugin } = fakeGateway();
    expect(await client.request(info.timezones)).toEqual(plugin.get("/info/timezones"));
  });
});

describe("backup upload", () => {
  it("uploadBackup: sends the backup file, without an API key", async () => {
    const { client } = fakeGateway({ client: { apiKey: undefined } });
    const file = { name: "deCONZ.tar.gz", content: new Blob(["backup"]) };
    await expect(client.request(config.uploadBackup, { file })).resolves.toBeUndefined();
  });
});
