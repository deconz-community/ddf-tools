/**
 * The `alarm-system` module and its websocket events, against the fake
 * plugin. Ids, devices and values are read from the fixture.
 */
import { describe, expect, it } from "vite-plus/test";
import { alarmSystem, type GatewayEventMessage } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import { FAKE_ALARM_CODE as CODE0 } from "./support/gateway/extra-routes.ts";
import type { FakePlugin } from "./support/gateway/fake-plugin.ts";

type Item = Record<string, unknown>;

function firstAlarmSystem(plugin: FakePlugin) {
  const [entry] = Object.entries(plugin.get("/alarmsystems") as Record<string, Item>);
  if (!entry) throw new Error("The fixture has no alarm system.");
  return { id: entry[0], system: entry[1] };
}

/** The uniqueid of the first sensor that matches, from the fixture. */
function sensorUniqueId(plugin: FakePlugin, keep: (sensor: Item) => boolean) {
  const sensor = Object.values(plugin.get("/sensors") as Record<string, Item>).find(keep);
  if (!sensor) throw new Error("The fixture has no matching sensor.");
  return sensor.uniqueid as string;
}

const isKeypad = (sensor: Item) => sensor.type === "ZHAAncillaryControl";
const hasPresence = (sensor: Item) => "presence" in ((sensor.state as Item | undefined) ?? {});

async function opened(plugin: FakePlugin) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const socket = plugin.sockets.at(-1);
    if (socket?.readyState === 1) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("The client never opened its websocket.");
}

describe("alarm system endpoints", () => {
  it("list and get: the alarm systems from the fixture", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const { id, system } = firstAlarmSystem(plugin);
    expect(await client.request(alarmSystem.list)).toEqual(plugin.get("/alarmsystems"));
    expect(await client.request(alarmSystem.get, { id })).toEqual(system);
    expect(mismatches).toEqual([]);
  });

  it("update: renames an alarm system", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    expect(await client.request(alarmSystem.update, { id, name: "Home" })).toEqual({
      name: "Home",
    });
    expect(plugin.get(`/alarmsystems/${id}`)).toMatchObject({ name: "Home" });
  });

  it("setConfig: sets the code and the delays", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    const result = await client.request(alarmSystem.setConfig, {
      id,
      code0: "4321",
      armed_away_exit_delay: 30,
    });
    expect(result).toEqual({ configured: true, armed_away_exit_delay: 30 });
    expect(plugin.get(`/alarmsystems/${id}/config`)).toMatchObject({ armed_away_exit_delay: 30 });
  });

  it("addDevice: adds a sensor with its arm mask and trigger", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    const uniqueid = sensorUniqueId(plugin, hasPresence);
    const result = await client.request(alarmSystem.addDevice, {
      id,
      uniqueid,
      armmask: "AS",
      trigger: "state/presence",
    });
    expect(result).toEqual({ added: `/alarmsystems/${id}/device/${uniqueid}` });
    expect(plugin.get(`/alarmsystems/${id}/devices`)).toMatchObject({
      [uniqueid]: { armmask: "AS" },
    });
  });

  it("addDevice: a keypad needs no arm mask", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    const uniqueid = sensorUniqueId(plugin, isKeypad);
    expect(await client.request(alarmSystem.addDevice, { id, uniqueid, keypad: true })).toEqual({
      added: `/alarmsystems/${id}/device/${uniqueid}`,
    });
  });

  it("addDevice: a device that is not a keypad needs an arm mask, checked before sending", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    const uniqueid = sensorUniqueId(plugin, hasPresence);
    await expect(client.request(alarmSystem.addDevice, { id, uniqueid })).rejects.toMatchObject({
      kind: "parse",
      code: "invalid_params",
    });
  });

  it("removeDevice: removes a device of the alarm system", async () => {
    const { client, plugin } = fakeGateway();
    const { id, system } = firstAlarmSystem(plugin);
    const [uniqueid] = Object.keys(system.devices as Item);
    expect(await client.request(alarmSystem.removeDevice, { id, uniqueid: uniqueid! })).toEqual({
      removed: `/alarmsystems/${id}/device/${uniqueid}`,
    });
    expect(plugin.get(`/alarmsystems/${id}/devices`)).not.toHaveProperty(uniqueid!);
  });

  it.each([
    ["armAway", alarmSystem.armAway, "armed_away"],
    ["armStay", alarmSystem.armStay, "armed_stay"],
    ["armNight", alarmSystem.armNight, "armed_night"],
    ["disarm", alarmSystem.disarm, "disarmed"],
  ] as const)("%s: sets the arm mode with the code", async (_name, endpoint, armmode) => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    expect(await client.request(endpoint, { id, code0: CODE0 })).toEqual({ config: { armmode } });
    expect(plugin.get(`/alarmsystems/${id}/config`)).toMatchObject({ armmode });
  });

  it("armAway: a wrong code is the plugin's invalid_value", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    await expect(client.request(alarmSystem.armAway, { id, code0: "0000" })).rejects.toMatchObject({
      kind: "deconz",
      code: "invalid_value",
    });
  });

  it("arming without code0 is rejected before sending", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    for (const endpoint of [
      alarmSystem.armAway,
      alarmSystem.armStay,
      alarmSystem.armNight,
      alarmSystem.disarm,
    ]) {
      // @ts-expect-error code0 is required
      await expect(client.request(endpoint, { id })).rejects.toMatchObject({
        kind: "parse",
        code: "invalid_params",
      });
    }
  });
});

describe("alarm system events", () => {
  it("validates the events of a change made through the client", async () => {
    const { client, plugin } = fakeGateway();
    const { id } = firstAlarmSystem(plugin);
    const iterator = client.events()[Symbol.asyncIterator]();
    const messages: Promise<IteratorResult<GatewayEventMessage>>[] = [iterator.next()];
    await opened(plugin);
    await client.request(alarmSystem.update, { id, name: "Home" });
    messages.push(iterator.next());
    await client.request(alarmSystem.armAway, { id, code0: CODE0 });
    const [renamed, armed] = await Promise.all(messages);
    expect(renamed!.value).toEqual({
      valid: true,
      event: { t: "event", e: "changed", r: "alarmsystems", id, attr: { name: "Home" } },
    });
    expect(armed!.value).toMatchObject({
      valid: true,
      event: { t: "event", e: "changed", r: "alarmsystems", id, config: { armmode: "armed_away" } },
    });
    await iterator.return?.();
  });

  it("validates a state event", async () => {
    const { client, plugin } = fakeGateway();
    const iterator = client.events()[Symbol.asyncIterator]();
    const next = iterator.next();
    await opened(plugin);
    const event = {
      t: "event",
      e: "changed",
      r: "alarmsystems",
      id: "1",
      state: { armstate: "exit_delay", seconds_remaining: 30 },
    };
    plugin.emit(event);
    expect((await next).value).toEqual({ valid: true, event });
    await iterator.return?.();
  });
});
