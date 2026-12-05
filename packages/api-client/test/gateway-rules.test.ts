/**
 * Every endpoint of the `rule`, `schedule` and `resourcelink` modules, against
 * the fake plugin. Ids and values are read from the fixture, so the tests keep
 * working when the hand-written fixture is replaced by a recorded one.
 */
import { describe, expect, it, vi } from "vite-plus/test";
import { ApiError, resourcelink, rule, schedule } from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import { FAKE_API_KEY, type FakePlugin } from "./support/gateway/fake-plugin.ts";

type Item = Record<string, unknown>;

function collection(plugin: FakePlugin, name: string) {
  return plugin.get(`/${name}`) as Record<string, Item>;
}

/** The id of the first item of a collection, from the fixture. */
function firstId(plugin: FakePlugin, name: string) {
  const id = Object.keys(collection(plugin, name))[0];
  if (id === undefined) throw new Error(`The fixture has no item in /${name}.`);
  return id;
}

/** An id no item of the collection has. */
function nextFreeId(plugin: FakePlugin, name: string) {
  return String(Math.max(0, ...Object.keys(collection(plugin, name)).map(Number)) + 1);
}

/** A condition on a state item of the fixture's first sensor that has one. */
function presenceCondition(plugin: FakePlugin) {
  for (const [id, sensor] of Object.entries(collection(plugin, "sensors"))) {
    const [item] = Object.keys((sensor.state as Item | undefined) ?? {});
    if (item) return { address: `/sensors/${id}/state/${item}`, operator: "dx" as const };
  }
  throw new Error("The fixture has no sensor with a state item.");
}

/** An action that turns the fixture's first group on. */
function groupAction(plugin: FakePlugin) {
  return {
    address: `/groups/${firstId(plugin, "groups")}/action`,
    method: "PUT" as const,
    body: { on: true },
  };
}

/** A fake gateway whose client must never send a request. */
function offline() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  return { ...fakeGateway({ client: { fetch } }), fetch };
}

/** A schedule command that turns the fixture's first group on, as the fixture's API key. */
function groupCommand(plugin: FakePlugin) {
  return {
    address: `/api/${FAKE_API_KEY}/groups/${firstId(plugin, "groups")}/action`,
    method: "PUT" as const,
    body: { on: true },
  };
}

describe("rule endpoints", () => {
  it("list and get: the rules from the fixture", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const rules = await client.request(rule.list);
    expect(Object.keys(rules)).toEqual(Object.keys(collection(plugin, "rules")));
    const id = firstId(plugin, "rules");
    const found = await client.request(rule.get, { id });
    expect(found.name).toBe(collection(plugin, "rules")[id]!.name);
    expect(found.conditions[0]!.address).toMatch(/^\//);
    expect(mismatches).toEqual([]);
  });

  it("create, update and delete: the rule lifecycle", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const { id } = await client.request(rule.create, {
      name: "Copy",
      conditions: [presenceCondition(plugin)],
      actions: [groupAction(plugin)],
      periodic: 0,
      status: "enabled",
    });
    expect((await client.request(rule.get, { id })).name).toBe("Copy");

    expect(await client.request(rule.update, { id, name: "Renamed", status: "disabled" })).toEqual({
      name: "Renamed",
      status: "disabled",
    });
    expect(plugin.get(`/rules/${id}`)).toMatchObject({ name: "Renamed", status: "disabled" });

    expect(await client.request(rule.delete, { id })).toEqual({ id });
    expect(plugin.get(`/rules/${id}`)).toBeUndefined();
    expect(mismatches).toEqual([]);
  });

  it("create: rejects a condition without address before the call", async () => {
    const { client, plugin, fetch } = offline();
    await expect(
      client.request(rule.create, {
        name: "Broken",
        // @ts-expect-error the condition has no address
        conditions: [{ operator: "dx" }],
        actions: [groupAction(plugin)],
      }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("create: rejects an unknown action method and more than 8 conditions", async () => {
    const { client, plugin, fetch } = offline();
    const condition = presenceCondition(plugin);
    await expect(
      client.request(rule.create, {
        name: "Broken",
        conditions: [condition],
        // @ts-expect-error PATCH is not a method rule actions support
        actions: [{ ...groupAction(plugin), method: "PATCH" }],
      }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    await expect(
      client.request(rule.create, {
        name: "Broken",
        conditions: Array.from({ length: 9 }, () => condition),
        actions: [groupAction(plugin)],
      }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("create: a condition on a missing resource is a deCONZ condition error (607)", async () => {
    const { client, plugin } = fakeGateway();
    const missing = nextFreeId(plugin, "sensors");
    const error = await client
      .request(rule.create, {
        name: "Ghost",
        conditions: [{ address: `/sensors/${missing}/state/presence`, operator: "dx" }],
        actions: [groupAction(plugin)],
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      kind: "deconz",
      code: "condition_error",
      status: 400,
      details: { type: 607, address: `/sensors/${missing}/state/presence` },
    });
  });

  it("update: an action on an unsupported resource is a deCONZ action error (608)", async () => {
    const { client, plugin } = fakeGateway();
    const id = firstId(plugin, "rules");
    await expect(
      client.request(rule.update, {
        id,
        actions: [{ address: "/devices/1/state", method: "PUT", body: { on: true } }],
      }),
    ).rejects.toMatchObject({
      kind: "deconz",
      code: "action_error",
      details: { type: 608, address: "/devices/1/state" },
    });
  });
});

describe("schedule endpoints", () => {
  it("list and get: the schedules from the fixture", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const schedules = await client.request(schedule.list);
    expect(Object.keys(schedules)).toEqual(Object.keys(collection(plugin, "schedules")));
    const id = firstId(plugin, "schedules");
    const found = await client.request(schedule.get, { id });
    expect(found.name).toBe(collection(plugin, "schedules")[id]!.name);
    expect(found.command.method).toBeTypeOf("string");
    expect(mismatches).toEqual([]);
  });

  it("create, update and delete: the schedule lifecycle", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const command = groupCommand(plugin);
    const { id } = await client.request(schedule.create, {
      name: "Night",
      command,
      localtime: "W127/T22:00:00",
      status: "enabled",
      autodelete: false,
    });
    expect(await client.request(schedule.get, { id })).toMatchObject({
      name: "Night",
      command,
      localtime: "W127/T22:00:00",
    });

    const result = await client.request(schedule.update, {
      id,
      description: "Every night",
      status: "disabled",
      localtime: "PT00:30:00A00:05:00",
    });
    expect(result).toEqual({
      description: "Every night",
      status: "disabled",
      localtime: "PT00:30:00A00:05:00",
    });
    expect(plugin.get(`/schedules/${id}`)).toMatchObject({ status: "disabled" });

    expect(await client.request(schedule.delete, { id })).toBe(`/schedules/${id} deleted.`);
    expect(plugin.get(`/schedules/${id}`)).toBeUndefined();
    expect(mismatches).toEqual([]);
  });

  it("create: needs a time or a local time", async () => {
    const { client, plugin, fetch } = offline();
    await expect(
      client.request(schedule.create, { command: groupCommand(plugin) }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("create: rejects a command method out of the list and a malformed time", async () => {
    const { client, plugin, fetch } = offline();
    await expect(
      client.request(schedule.create, {
        // @ts-expect-error PATCH is not a method schedules support
        command: { ...groupCommand(plugin), method: "PATCH" },
        localtime: "PT00:10:00",
      }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    for (const localtime of ["T07:00:00", "W128/T07:00:00", "PT7:00", "tomorrow"]) {
      await expect(
        client.request(schedule.create, { command: groupCommand(plugin), localtime }),
        localtime,
      ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("resourcelink endpoints", () => {
  it("list and get: the resource links from the fixture", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const links = await client.request(resourcelink.list);
    expect(Object.keys(links)).toEqual(Object.keys(collection(plugin, "resourcelinks")));
    const id = firstId(plugin, "resourcelinks");
    const found = await client.request(resourcelink.get, { id });
    expect(found.links).toEqual(collection(plugin, "resourcelinks")[id]!.links);
    expect(mismatches).toEqual([]);
  });

  it("create, update and delete: the resource link lifecycle", async () => {
    const { client, plugin, mismatches } = fakeGateway();
    const links = [`/rules/${firstId(plugin, "rules")}`, `/groups/${firstId(plugin, "groups")}`];
    const { id } = await client.request(resourcelink.create, {
      name: "Kitchen",
      classid: 1,
      links,
    });
    expect(await client.request(resourcelink.get, { id })).toMatchObject({
      name: "Kitchen",
      type: "Link",
      description: "",
      recycle: false,
      links,
    });

    expect(
      await client.request(resourcelink.update, { id, recycle: true, links: links.slice(1) }),
    ).toEqual({
      recycle: true,
      links: links.slice(1),
    });

    expect(await client.request(resourcelink.delete, { id })).toBe(`/resourcelinks/${id} deleted.`);
    expect(plugin.get(`/resourcelinks/${id}`)).toBeUndefined();
    expect(mismatches).toEqual([]);
  });

  it("create: rejects a link that is not a resource path and a non-integer class id", async () => {
    const { client, fetch } = offline();
    await expect(
      client.request(resourcelink.create, { name: "Broken", classid: 1, links: ["sensors"] }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    await expect(
      client.request(resourcelink.create, { name: "Broken", classid: 1.5, links: ["/sensors/1"] }),
    ).rejects.toMatchObject({ kind: "parse", code: "invalid_params" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
