/**
 * The `scene` module and the light memberships, against the fake plugin.
 * Group, scene and light ids are read from the fixture, so the tests keep
 * working when the hand-written fixture is replaced by a recorded one.
 */
import { describe, expect, it } from "vite-plus/test";
import { group, light, scene } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import type { FakePlugin } from "./support/gateway/fake-plugin.ts";

/** Waits until the client opened its websocket on the fake plugin. */
async function opened(plugin: FakePlugin) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (plugin.sockets.at(-1)?.readyState === 1) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("The client never opened its websocket.");
}

type Scenes = Record<string, { name: string; lights: string[] }>;

/** The first group of the fixture that has a scene with a light, and that scene. */
function sceneOf(plugin: FakePlugin) {
  for (const gid of Object.keys(plugin.get("/groups") as object)) {
    const scenes = (plugin.get(`/groups/${gid}/scenes`) ?? {}) as Scenes;
    const found = Object.entries(scenes).find(([, item]) => item.lights.length > 0);
    if (found) return { gid, sid: found[0], scene: found[1], lid: found[1].lights[0]! };
  }
  throw new Error("The fixture has no group with a scene.");
}

describe("scene endpoints", () => {
  it("list: the scenes of a group, keyed by id", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const { gid, sid, scene: stored } = sceneOf(plugin);
    const scenes = await client.request(scene.list, { gid });
    expect(mismatches).toEqual([]);
    expect(Object.keys(scenes)).toEqual(Object.keys(plugin.get(`/groups/${gid}/scenes`) as object));
    expect(scenes[sid]).toMatchObject({ name: stored.name, lights: stored.lights });
  });

  it("get: a scene, with the state of each light", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const { gid, sid, scene: stored, lid } = sceneOf(plugin);
    const result = await client.request(scene.get, { gid, sid });
    expect(mismatches).toEqual([]);
    expect(result.name).toBe(stored.name);
    expect(result.lights.map((light) => light.id)).toContain(lid);
  });

  it("create: saves the current state of the group's lights as a new scene", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const { gid } = sceneOf(plugin);
    const { id: sid } = await client.request(scene.create, { gid, name: "Reading" });
    expect(Object.keys(await client.request(scene.list, { gid }))).toContain(sid);
    const created = await client.request(scene.get, { gid, sid });
    expect(created.name).toBe("Reading");
    const groupLights = (plugin.get(`/groups/${gid}`) as { lights: string[] }).lights;
    expect(created.lights.map((light) => light.id)).toEqual(groupLights);
    expect(plugin.get(`/groups/${gid}/scenes`)).toHaveProperty(sid);
    expect(plugin.get(`/groups/${gid}`)).toMatchObject({
      scenes: expect.arrayContaining([expect.objectContaining({ id: sid, name: "Reading" })]),
    });
    expect(mismatches).toEqual([]);
  });

  it("update: renames a scene", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid } = sceneOf(plugin);
    expect(await client.request(scene.update, { gid, sid, name: "Night" })).toEqual({
      name: "Night",
    });
    expect((await client.request(scene.get, { gid, sid })).name).toBe("Night");
    expect((await client.request(scene.list, { gid }))[sid]!.name).toBe("Night");
  });

  it("delete: deletes a scene from its group", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid } = sceneOf(plugin);
    expect(await client.request(scene.delete, { gid, sid })).toEqual({ id: sid });
    expect(await client.request(scene.list, { gid })).not.toHaveProperty(sid);
    expect(
      (plugin.get(`/groups/${gid}`) as { scenes: Array<{ id: string }> }).scenes,
    ).not.toContainEqual(expect.objectContaining({ id: sid }));
    await expect(client.request(scene.get, { gid, sid })).rejects.toMatchObject({
      kind: "deconz",
      code: "resource_not_available",
    });
  });

  it("store: saves the current state of the lights in the scene", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const { gid, sid, lid } = sceneOf(plugin);
    await client.request(light.setState, { id: lid, on: true, bri: 200 });
    const stored = await client.request(scene.store, { gid, sid, transitiontime: 20 });
    expect(stored).toEqual({ id: sid });
    const saved = await client.request(scene.get, { gid, sid });
    expect(saved.lights.find((light) => light.id === lid)).toMatchObject({
      on: true,
      bri: 200,
      transitiontime: 20,
    });
    expect((await client.request(scene.list, { gid }))[sid]!.transitiontime).toBe(20);
    expect(mismatches).toEqual([]);
  });

  it("store: sends a JSON body even without fields, which the plugin requires", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid } = sceneOf(plugin);
    expect(await client.request(scene.store, { gid, sid })).toEqual({ id: sid });
  });

  it("recall: applies the scene, and the gateway emits scene-called with its group", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid, lid } = sceneOf(plugin);
    const saved = (await client.request(scene.get, { gid, sid })).lights.find(
      (light) => light.id === lid,
    )!;
    const iterator = client.events()[Symbol.asyncIterator]();
    const next = iterator.next();
    await opened(plugin);
    expect(await client.request(scene.recall, { gid, sid })).toEqual({ id: sid });
    expect((await next).value).toEqual({
      valid: true,
      event: { t: "event", e: "scene-called", r: "scenes", gid, scid: sid },
    });
    await iterator.return?.();
    expect(plugin.get(`/lights/${lid}/state`)).toMatchObject({ on: saved.on, bri: saved.bri });
  });

  it("setLightState: changes the state a scene saves for one light", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid, lid } = sceneOf(plugin);
    const result = await client.request(scene.setLightState, {
      gid,
      sid,
      lid,
      on: true,
      bri: 42,
      xy: [0.3, 0.4],
    });
    expect(result).toEqual({ id: sid });
    const saved = (await client.request(scene.get, { gid, sid })).lights.find(
      (light) => light.id === lid,
    );
    expect(saved).toMatchObject({ on: true, bri: 42, colormode: "xy" });
    expect(saved!.x).toBeCloseTo(0.3, 3);
  });

  it("setLightState: refuses a light the scene does not hold", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid } = sceneOf(plugin);
    const scenes = plugin.get(`/groups/${gid}/scenes`) as Scenes;
    const outside = Object.keys(plugin.get("/lights") as object).find(
      (id) => !scenes[sid]!.lights.includes(id),
    )!;
    await expect(
      client.request(scene.setLightState, { gid, sid, lid: outside, on: true }),
    ).rejects.toMatchObject({ kind: "deconz", code: "resource_not_available" });
  });

  it("setLightState: needs at least one field", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid, lid } = sceneOf(plugin);
    await expect(client.request(scene.setLightState, { gid, sid, lid })).rejects.toMatchObject({
      kind: "parse",
    });
  });
});

describe("light memberships", () => {
  it("removeFromScenes: takes a light out of every scene, leaving its groups", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid, lid } = sceneOf(plugin);
    expect(await client.request(light.removeFromScenes, { id: lid })).toEqual({ id: lid });
    expect((await client.request(scene.list, { gid }))[sid]!.lights).not.toContain(lid);
    const saved = (await client.request(scene.get, { gid, sid })).lights;
    expect(saved.map((light) => light.id)).not.toContain(lid);
    expect((await client.request(group.get, { id: gid })).lights).toContain(lid);
  });

  it("removeFromGroups: takes a light out of every group and their scenes", async () => {
    const { client, plugin } = fakeGateway();
    const { gid, sid, lid } = sceneOf(plugin);
    expect(await client.request(light.removeFromGroups, { id: lid })).toEqual({ id: lid });
    expect((await client.request(group.get, { id: gid })).lights).not.toContain(lid);
    expect((await client.request(scene.list, { gid }))[sid]!.lights).not.toContain(lid);
  });

  it("refuses an unknown light", async () => {
    const { client } = fakeGateway();
    for (const endpoint of [light.removeFromScenes, light.removeFromGroups]) {
      await expect(client.request(endpoint, { id: "999" })).rejects.toMatchObject({
        kind: "deconz",
        code: "resource_not_available",
      });
    }
  });
});
