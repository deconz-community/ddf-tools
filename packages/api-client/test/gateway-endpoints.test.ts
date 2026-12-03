/**
 * Every endpoint of the `config`, `light`, `sensor` and `group` modules,
 * against the fake plugin. Ids and values are read from the fixture, so the
 * tests keep working when the hand-written fixture is replaced by a recorded one.
 */
import { describe, expect, it } from "vite-plus/test";
import { config, group, light, sensor } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import type { FakePlugin } from "./support/gateway/fake-plugin.ts";

type Item = Record<string, unknown> & { state?: Record<string, unknown> };

function items(plugin: FakePlugin, collection: string): Array<[string, Item]> {
  return Object.entries(plugin.get(`/${collection}`) as Record<string, Item>);
}

/** The id of the first item that matches, from the fixture. */
function idOf(plugin: FakePlugin, collection: string, keep: (item: Item) => boolean = () => true) {
  const found = items(plugin, collection).find(([, item]) => keep(item));
  if (!found) throw new Error(`The fixture has no matching item in /${collection}.`);
  return found[0];
}

const hasOnState = (item: Item) => typeof item.state?.on === "boolean";

describe("config endpoints", () => {
  it("fullState: the configuration and every resource collection", async () => {
    const { client, plugin } = fakeGateway();
    const state = await client.request(config.fullState);
    expect(state.config.bridgeid).toBe((plugin.get("/config") as Item).bridgeid);
    expect(Object.keys(state.lights)).toEqual(items(plugin, "lights").map(([id]) => id));
    expect(state).toHaveProperty("sensors");
    expect(state).toHaveProperty("groups");
  });

  it("getBasic: the bridge ID, without an API key", async () => {
    const { client, plugin } = fakeGateway({ client: { apiKey: undefined } });
    const basic = await client.request(config.getBasic);
    expect(basic.bridgeid).toBe((plugin.get("/config") as Item).bridgeid);
    expect(basic).not.toHaveProperty("whitelist");
  });

  it("get: the whole configuration", async () => {
    const { client } = fakeGateway();
    const settings = await client.request(config.get);
    expect(settings.whitelist).toBeTypeOf("object");
    expect(settings.websocketport).toBeTypeOf("number");
  });

  it("update: changes the given fields only", async () => {
    const { client, plugin } = fakeGateway();
    const result = await client.request(config.update, { name: "Renamed-GW", permitjoin: 60 });
    expect(result).toEqual({ name: "Renamed-GW", permitjoin: 60 });
    expect(plugin.get("/config")).toMatchObject({ name: "Renamed-GW", permitjoin: 60 });
  });

  it("update: accepts the five keys rest-client was missing", async () => {
    const { client } = fakeGateway();
    const params = {
      disablePermitJoinAutoOff: true,
      homebridgeupdate: false,
      localtime: "2026-01-01T12:00:00",
      networkopenduration: 120,
      rgbwdisplay: "1",
    };
    // The fake plugin ignores unknown config keys, like the real one: only validation matters here.
    await expect(client.request(config.update, params)).resolves.toBeDefined();
  });

  it("updateSoftware: accepts swupdate2.state, sent by ARM gateways", async () => {
    const { client, mismatches } = fakeGateway();
    const result = await client.request(config.updateSoftware);
    expect(result).toEqual({ update: "2.28.1", swupdate2: { state: "transferring" } });
    expect(mismatches).toEqual([]);
  });

  it.each([
    ["updateFirmware", config.updateFirmware, { updatefirmware: true }],
    ["export", config.export, { export: "success" }],
    ["import", config.import, { import: "success" }],
    ["restart", config.restart, { restart: true }],
    ["restartApp", config.restartApp, { restartapp: true }],
    ["shutdown", config.shutdown, { shutdown: true }],
  ] as const)("%s: runs the action", async (_name, endpoint, expected) => {
    const { client } = fakeGateway();
    expect(await client.request(endpoint)).toEqual(expected);
  });

  it("reset: sends the reset options", async () => {
    const { client } = fakeGateway();
    expect(await client.request(config.reset, { resetGW: false, deleteDB: false })).toEqual({
      reset: "success",
    });
  });

  it("password: changes the admin password", async () => {
    const { client } = fakeGateway();
    const result = await client.request(config.password, {
      username: "delight",
      oldhash: btoa("delight:old"),
      newhash: btoa("delight:new"),
    });
    expect(result).toEqual({ password: "changed" });
  });

  it("resetPassword: an empty 200 is a success", async () => {
    const { client } = fakeGateway();
    await expect(client.request(config.resetPassword)).resolves.toBeUndefined();
  });

  it("resetPassword: still throws the error of a 200 in Hue mode", async () => {
    const { client } = fakeGateway({
      publicRoutes: [
        {
          method: "DELETE",
          path: "/api/config/password",
          handle: ({ plugin }) =>
            plugin.json([
              {
                error: {
                  type: 1,
                  address: "/api/config/password",
                  description: "unauthorized user",
                },
              },
            ]),
        },
      ],
    });
    await expect(client.request(config.resetPassword)).rejects.toMatchObject({
      kind: "deconz",
      code: "unauthorized_user",
    });
  });

  it("wifiScan: the networks around the gateway", async () => {
    const { client } = fakeGateway();
    expect(await client.request(config.wifiScan)).toMatchObject({ cells: expect.any(Array) });
  });

  it("getWifi and wifi: read and configure the Wi-Fi", async () => {
    const { client } = fakeGateway();
    expect(await client.request(config.getWifi)).toHaveProperty("type");
    expect(await client.request(config.wifi, { type: "client", name: "network-2" })).toEqual({
      type: "client",
      name: "network-2",
    });
  });

  it("wifiRestore: restores the previous Wi-Fi configuration", async () => {
    const { client } = fakeGateway();
    expect(await client.request(config.wifiRestore)).toEqual({
      restore: "original configuration restored",
    });
  });

  it("getZigbee and zigbee: read and restore a saved Zigbee configuration", async () => {
    const { client } = fakeGateway();
    const saved = (await client.request(config.getZigbee)) as Array<{ id: string }>;
    expect(saved.length).toBeGreaterThan(0);
    expect(await client.request(config.zigbee, { id: saved[0]!.id })).toEqual({
      [saved[0]!.id]: "restored",
    });
  });

  it("homebridgeReset: resets Homebridge", async () => {
    const { client } = fakeGateway();
    expect(await client.request(config.homebridgeReset)).toEqual({ reset: true });
  });

  it("createApiKey, getChallenge, deleteApiKey: the key lifecycle", async () => {
    const { client, unlock } = fakeGateway();
    unlock();
    const { username } = await client.request(config.createApiKey, { devicetype: "test#host" });
    expect(await client.request(config.getChallenge)).toHaveProperty("challenge");
    const revoked = await client.request(config.deleteApiKey, { key: username });
    expect(revoked).toBe(`/config/whitelist/${username} deleted.`);
  });
});

describe("light endpoints", () => {
  it("list and get: the lights from the fixture", async () => {
    const { client, plugin } = fakeGateway();
    const lights = await client.request(light.list);
    expect(Object.keys(lights)).toEqual(items(plugin, "lights").map(([id]) => id));
    const id = idOf(plugin, "lights");
    expect((await client.request(light.get, { id })).name).toBe(lights[id]!.name);
  });

  it("update: renames a light", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "lights");
    expect(await client.request(light.update, { id, name: "Renamed" })).toEqual({
      name: "Renamed",
    });
    expect(plugin.get(`/lights/${id}`)).toMatchObject({ name: "Renamed" });
  });

  it("update: accepts powerup, calibration and reverse", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "lights");
    const stored = plugin.get(`/lights/${id}`) as Item;
    Object.assign(stored, { powerup: 0, calibration: false, reverse: false });
    const result = await client.request(light.update, {
      id,
      powerup: 1,
      calibration: true,
      reverse: true,
    });
    expect(result).toEqual({ powerup: 1, calibration: true, reverse: true });
  });

  it("delete: deletes a light, and resets it with reset", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "lights");
    expect(await client.request(light.delete, { id, reset: true })).toEqual({ reset: true, id });
    expect(plugin.get(`/lights/${id}`)).toBeUndefined();
  });

  it("setState: changes the state", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "lights", hasOnState);
    const on = !(plugin.get(`/lights/${id}/state`) as Item).on;
    expect(await client.request(light.setState, { id, on })).toEqual({ on });
    expect(plugin.get(`/lights/${id}/state`)).toMatchObject({ on });
  });

  it("setConfig: changes the configuration", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "lights");
    const stored = plugin.get(`/lights/${id}`) as Item;
    stored.config ??= {};
    Object.assign(stored.config as Item, { locked: false });
    expect(await client.request(light.setConfig, { id, locked: true })).toEqual({ locked: true });
  });

  it("search and getNew: look for new lights", async () => {
    const { client } = fakeGateway();
    expect(await client.request(light.search)).toMatchObject({ duration: expect.any(Number) });
    expect(await client.request(light.getNew)).toHaveProperty("lastscan");
  });

  it("data: the history of a light", async () => {
    const { client, plugin } = fakeGateway();
    const id = Object.keys(plugin.get("/lights") as object).find(
      (light) => plugin.get(`/lights/${light}/data`) !== undefined,
    )!;
    const history = await client.request(light.data, {
      id,
      maxrecords: 10,
      fromtime: "2026-01-01T00:00:00",
    });
    expect(Array.isArray(history)).toBe(true);
  });
});

describe("sensor endpoints", () => {
  it("list and get: the sensors from the fixture", async () => {
    const { client, plugin } = fakeGateway();
    const sensors = await client.request(sensor.list);
    expect(Object.keys(sensors)).toEqual(items(plugin, "sensors").map(([id]) => id));
    const id = idOf(plugin, "sensors");
    expect((await client.request(sensor.get, { id })).name).toBe(sensors[id]!.name);
  });

  it("create: creates a CLIP sensor", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = await client.request(sensor.create, {
      name: "Virtual flag",
      type: "CLIPGenericFlag",
      modelid: "virtual",
      manufacturername: "ddf-tools",
      swversion: "1.0",
      uniqueid: "virtual-flag-1",
    });
    expect(plugin.get(`/sensors/${id}`)).toMatchObject({ name: "Virtual flag" });
  });

  it("create: requires the fields the plugin requires", async () => {
    const { client } = fakeGateway();
    await expect(
      // @ts-expect-error the type and identifiers are missing
      client.request(sensor.create, { name: "Incomplete" }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
  });

  it("search and getNew: look for new sensors", async () => {
    const { client } = fakeGateway();
    expect(await client.request(sensor.search)).toMatchObject({ duration: expect.any(Number) });
    expect(await client.request(sensor.getNew)).toHaveProperty("lastscan");
  });

  it("update: renames a sensor", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "sensors");
    expect(await client.request(sensor.update, { id, name: "Renamed" })).toEqual({
      name: "Renamed",
    });
  });

  it("delete: deletes a sensor", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "sensors");
    expect(await client.request(sensor.delete, { id })).toEqual({ id });
    expect(plugin.get(`/sensors/${id}`)).toBeUndefined();
  });

  it("setConfig: changes a config item", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "sensors", (item) => typeof (item.config as Item)?.on === "boolean");
    expect(await client.request(sensor.setConfig, { id, on: false })).toEqual({ on: false });
    expect(plugin.get(`/sensors/${id}/config`)).toMatchObject({ on: false });
  });

  it("setState: changes a state item", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "sensors", (item) => typeof item.state?.presence === "boolean");
    expect(await client.request(sensor.setState, { id, presence: true })).toEqual({
      presence: true,
    });
  });

  it("data: the history of a sensor", async () => {
    const { client, plugin } = fakeGateway();
    const id = Object.keys(plugin.get("/sensors") as object).find(
      (sensor) => plugin.get(`/sensors/${sensor}/data`) !== undefined,
    )!;
    const history = await client.request(sensor.data, {
      id,
      maxrecords: 10,
      fromtime: "2026-01-01T00:00:00",
    });
    expect(Array.isArray(history)).toBe(true);
  });

  it("setSchedule and deleteSchedule: a thermostat's weekly schedule", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "sensors");
    const transitions = [{ localtime: "T06:00", heatsetpoint: 2100 }];
    const set = await client.request(sensor.setSchedule, { id, weekdays: "W127", transitions });
    expect(set).toEqual({ config: { schedule: { W127: transitions } } });
    const deleted = await client.request(sensor.deleteSchedule, { id, weekdays: "W127" });
    expect(deleted).toBe(`/sensors/${id}/config/schedule/W127 deleted.`);
  });

  it("setSchedule: rejects an invalid weekday pattern", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "sensors");
    await expect(
      client.request(sensor.setSchedule, {
        id,
        weekdays: "W128",
        transitions: [{ localtime: "T06:00", heatsetpoint: 2100 }],
      }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
  });
});

describe("group endpoints", () => {
  it("list and get: the groups from the fixture", async () => {
    const { client, plugin } = fakeGateway();
    const groups = await client.request(group.list);
    expect(Object.keys(groups)).toEqual(items(plugin, "groups").map(([id]) => id));
    const id = idOf(plugin, "groups");
    expect((await client.request(group.get, { id })).name).toBe(groups[id]!.name);
  });

  it("create, update and delete: the group lifecycle", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = await client.request(group.create, { name: "Kitchen" });
    expect(plugin.get(`/groups/${id}`)).toMatchObject({ name: "Kitchen" });
    const lightId = idOf(plugin, "lights");
    expect(await client.request(group.update, { id, lights: [lightId] })).toEqual({
      lights: [lightId],
    });
    expect(await client.request(group.delete, { id })).toEqual({ id });
    expect(plugin.get(`/groups/${id}`)).toBeUndefined();
  });

  it("setState: changes the state of the group's lights", async () => {
    const { client, plugin } = fakeGateway();
    const id = idOf(plugin, "groups", (item) => typeof (item.action as Item)?.on === "boolean");
    expect(await client.request(group.setState, { id, on: true })).toEqual({ on: true });
    expect(plugin.get(`/groups/${id}/action`)).toMatchObject({ on: true });
  });
});
