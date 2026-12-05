/**
 * The fixture recorded on a real gateway (`test/support/fixtures/gateway/`,
 * written by `record-fixtures`): its bodies match the endpoint schemas, the
 * client reads it through the fake plugin, and its events parse.
 */
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { parseEventMessage } from "../src/gateway/events.js";
import { device, group, light, scene, sensor } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import { type GatewayFixture, loadFixture } from "./support/gateway/fixture.ts";
import { checkBodies } from "./support/gateway/read-endpoints.ts";

const directory = resolve(import.meta.dirname, "support/fixtures/gateway");

let recorded: GatewayFixture;
beforeAll(async () => {
  recorded = await loadFixture(directory);
});

describe("recorded gateway fixture", () => {
  it("names the firmware and plugin it was recorded with", () => {
    expect(recorded.meta.firmware).toMatch(/^0x[0-9a-f]{8}$/i);
    expect(recorded.meta.plugin).toMatch(/^\d+\.\d+\.\d+/);
    expect(recorded.meta.pluginCommit).toMatch(/^[0-9a-f]{7,40}$/);
  });

  it("every recorded body matches its endpoint's schema", () => {
    const { failures } = checkBodies(recorded.basicConfig, recorded.resources);
    expect(failures).toEqual([]);
  });

  it("the client reads the recorded lights, sensors, groups, scenes and devices", async () => {
    const { client, mismatches } = fakeGateway({ fixture: structuredClone(recorded) });

    const lights = await client.request(light.list);
    expect(Object.keys(lights).length).toBeGreaterThan(0);
    for (const id of Object.keys(lights)) await client.request(light.get, { id });

    const sensors = await client.request(sensor.list);
    for (const id of Object.keys(sensors)) await client.request(sensor.get, { id });

    const groups = await client.request(group.list);
    for (const id of Object.keys(groups)) {
      await client.request(group.get, { id });
      const scenes = await client.request(scene.list, { gid: id });
      for (const sid of Object.keys(scenes)) await client.request(scene.get, { gid: id, sid });
    }

    // A uniqueid is sent as is: the plugin does not decode `%3A`.
    const uniqueids = await client.request(device.list);
    expect(uniqueids.length).toBeGreaterThan(0);
    for (const uniqueid of uniqueids) {
      await expect(client.request(device.get, { uniqueid })).resolves.toMatchObject({ uniqueid });
    }

    expect(mismatches.filter((m) => m.issues.some((i) => i.code !== "unrecognized_keys"))).toEqual(
      [],
    );
  });

  it("every recorded websocket event parses", () => {
    expect(recorded.events.length).toBeGreaterThan(0);
    const invalid = recorded.events
      .map(({ message }) => parseEventMessage(message))
      .filter((parsed) => !parsed.valid);
    expect(invalid).toEqual([]);
  });
});
