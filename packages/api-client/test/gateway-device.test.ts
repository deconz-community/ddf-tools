/**
 * The `device` module (the plugin's « Unstable API »), against the fake plugin.
 * Ids and values are read from the fixture.
 */
import { describe, expect, it } from "vite-plus/test";
import { ApiError, device } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import type { FakePlugin } from "./support/gateway/fake-plugin.ts";

type Item = Record<string, unknown>;

/** The uniqueid of the first device the fixture describes in detail, and that device. */
function describedDevice(plugin: FakePlugin, keep: (item: Item) => boolean = () => true) {
  for (const uniqueid of plugin.get("/devices") as string[]) {
    const item = plugin.get(`/devices/${uniqueid}`) as Item | undefined;
    if (item && keep(item)) return { uniqueid, item };
  }
  throw new Error("The fixture describes no matching device.");
}

const unknownDevice = "00:00:00:00:00:00:00:00";

describe("device endpoints", () => {
  it("list: the uniqueid of every device", async () => {
    const { client, plugin } = fakeGateway();
    expect(await client.request(device.list)).toEqual(plugin.get("/devices"));
  });

  it("get: a device and its subdevices, by uniqueid", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const { uniqueid, item } = describedDevice(plugin);
    const found = await client.request(device.get, { uniqueid });
    expect(found.uniqueid).toBe(uniqueid);
    expect(found.subdevices).toEqual(item.subdevices);
    expect(mismatches).toEqual([]);
  });

  it("get: a 404 with an empty body is a clean http ApiError", async () => {
    const { client } = fakeGateway();
    const error = await client
      .request(device.get, { uniqueid: unknownDevice })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "http", status: 404 });
  });

  it("reloadDdf: reloads the device's DDF with a PUT", async () => {
    const { client, plugin } = fakeGateway();
    const { uniqueid } = describedDevice(plugin);
    expect(device.reloadDdf.method).toBe("PUT");
    expect(await client.request(device.reloadDdf, { uniqueid })).toEqual({ reload: uniqueid });
  });

  it("setDdfPolicy: sets the policy, and the bundle hash a pin needs", async () => {
    const { client, plugin } = fakeGateway();
    const { uniqueid } = describedDevice(plugin);
    expect(await client.request(device.setDdfPolicy, { uniqueid, policy: "latest" })).toEqual({
      policy: "latest",
    });
    const hash = "ab".repeat(32);
    expect(await client.request(device.setDdfPolicy, { uniqueid, policy: "pin", hash })).toEqual({
      policy: "pin",
      hash,
    });
    expect(plugin.get(`/devices/${uniqueid}`)).toMatchObject({ ddf_policy: "pin", ddf_hash: hash });
  });

  it("setDdfPolicy: a pin without a hash is rejected before sending", async () => {
    const { client, plugin } = fakeGateway();
    const { uniqueid } = describedDevice(plugin);
    await expect(
      client.request(device.setDdfPolicy, { uniqueid, policy: "pin" }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
  });

  it("getDdf and getDdfFull: the DDF the device runs on", async () => {
    const { client, plugin } = fakeGateway();
    const { uniqueid } = describedDevice(plugin, (item) => item.productid !== undefined);
    expect(await client.request(device.getDdf, { uniqueid })).toEqual(
      plugin.get(`/devices/${uniqueid}/ddf`),
    );
    expect(await client.request(device.getDdfFull, { uniqueid })).toEqual(
      plugin.get(`/devices/${uniqueid}/ddffull`),
    );
  });

  it("getDdf: an unknown device is a clean http ApiError", async () => {
    const { client } = fakeGateway();
    await expect(client.request(device.getDdf, { uniqueid: unknownDevice })).rejects.toMatchObject({
      kind: "http",
      status: 404,
    });
  });

  it("introspect: the device's introspection", async () => {
    const { client, plugin } = fakeGateway();
    const { uniqueid } = describedDevice(plugin, (item) => item.productid !== undefined);
    expect(await client.request(device.introspect, { uniqueid })).toEqual({ introspect: false });
  });

  it("introspectItem: the type of one item of a sensor", async () => {
    const { client, plugin } = fakeGateway();
    const { item } = describedDevice(plugin, (entry) => entry.productid !== undefined);
    const sub = (item.subdevices as Item[])[0]!;
    const result = await client.request(device.introspectItem, {
      uniqueid: sub.uniqueid as string,
      item: "state/presence",
    });
    expect(result).toEqual({ type: "bool" });
  });

  it("introspectItem: keeps the slashes of the item path", () => {
    const { client } = fakeGateway();
    const url = client.url(device.introspectItem, {
      uniqueid: "00:15:8d:00:00:00:00:03-01-0406",
      item: "cap/color/ct/min",
    });
    expect(
      url.endsWith(
        "/devices/00%3A15%3A8d%3A00%3A00%3A00%3A00%3A03-01-0406/cap/color/ct/min/introspect",
      ),
    ).toBe(true);
  });

  it("setInstallCode: registers an install code and returns its MMO hash", async () => {
    const { client, plugin } = fakeGateway();
    const { uniqueid } = describedDevice(plugin);
    const installcode = "83FED3407A939723A5C639B26916D505C3B5";
    const result = await client.request(device.setInstallCode, { uniqueid, installcode });
    expect(result.installcode).toBe(installcode);
    expect(result.mmohash).toMatch(/^[0-9A-Fa-f]{32}$/);
  });
});
