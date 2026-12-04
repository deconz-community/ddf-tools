import { describe, expect, it } from "vite-plus/test";
import * as gateway from "../src/gateway/index.js";
import type { EndpointDefinition } from "../src/gateway/index.js";

const modules = {
  config: gateway.config,
  light: gateway.light,
  sensor: gateway.sensor,
  group: gateway.group,
  scene: gateway.scene,
  rule: gateway.rule,
  schedule: gateway.schedule,
  resourcelink: gateway.resourcelink,
} as Record<string, Record<string, EndpointDefinition>>;

const endpoints = Object.entries(modules).flatMap(([module, members]) =>
  Object.entries(members).map(([key, endpoint]) => ({
    module,
    name: `${module}.${key}`,
    endpoint,
  })),
);

const named = (keep: (endpoint: EndpointDefinition) => boolean) =>
  endpoints
    .filter(({ endpoint }) => keep(endpoint))
    .map(({ name }) => name)
    .sort();

describe("gateway endpoint metadata", () => {
  it("keeps API key creation, the challenge, key revocation and the backup upload out of generated interfaces", () => {
    expect(named((endpoint) => endpoint.internal === true)).toEqual([
      "config.createApiKey",
      "config.deleteApiKey",
      "config.getChallenge",
      "config.uploadBackup",
    ]);
  });

  it("states destructive explicitly on every endpoint", () => {
    expect(endpoints.filter(({ endpoint }) => typeof endpoint.destructive !== "boolean")).toEqual(
      [],
    );
  });

  it("marks deletions, resets, restarts and shutdowns as destructive", () => {
    const destructive = named((endpoint) => endpoint.destructive);
    for (const name of [
      "light.delete",
      "sensor.delete",
      "group.delete",
      "scene.delete",
      "light.removeFromScenes",
      "light.removeFromGroups",
      "rule.delete",
      "schedule.delete",
      "resourcelink.delete",
      "sensor.deleteSchedule",
      "config.deleteApiKey",
      "config.reset",
      "config.resetPassword",
      "config.restart",
      "config.restartApp",
      "config.shutdown",
      "config.import",
      "config.zigbee",
      "config.wifiRestore",
      "config.homebridgeReset",
    ]) {
      expect(destructive).toContain(name);
    }
    // Every DELETE is destructive; reads never are.
    expect(named((endpoint) => endpoint.method === "DELETE" && !endpoint.destructive)).toEqual([]);
    expect(named((endpoint) => endpoint.method === "GET" && endpoint.destructive)).toEqual([]);
  });

  it("names the resource behind each light, sensor and group id", () => {
    for (const { module, name, endpoint } of endpoints) {
      if (module === "config") continue;
      const id = endpoint.params.id;
      if (!endpoint.path.includes(":id")) continue;
      expect(id?.resource, name).toBe(module);
      expect(id?.knownParam, name).toBe(`${module}/id`);
    }
  });

  it("does not mark recalling or storing a scene as destructive", () => {
    expect(gateway.scene.recall.destructive).toBe(false);
    expect(gateway.scene.store.destructive).toBe(false);
  });

  it("names the group, the scene and the light behind each scene path parameter", () => {
    const expected = { gid: "group", sid: "scene", lid: "light" } as const;
    for (const { module, name, endpoint } of endpoints) {
      if (module !== "scene") continue;
      const inPath = [...endpoint.path.matchAll(/:(\w+)/g)].map((match) => match[1]!);
      expect(inPath.slice(0, 2), name).toEqual(["gid", "sid"].slice(0, inPath.length));
      for (const param of inPath) {
        const resource = expected[param as keyof typeof expected];
        expect(endpoint.params[param]?.resource, `${name}:${param}`).toBe(resource);
        expect(endpoint.params[param]?.knownParam, `${name}:${param}`).toBe(`${resource}/id`);
      }
    }
  });

  it("gives the resource lists their table columns", () => {
    for (const endpoint of [
      gateway.light.list,
      gateway.sensor.list,
      gateway.group.list,
      gateway.scene.list,
    ]) {
      expect(endpoint.display?.columns[0]).toBe("id");
      expect(endpoint.display?.columns).toContain("name");
    }
  });

  it("tags the light, sensor and group modules with the resource of their events", () => {
    for (const [module, r] of [
      ["light", "lights"],
      ["sensor", "sensors"],
      ["group", "groups"],
      ["scene", "scenes"],
    ] as const) {
      const tagged = endpoints.filter((entry) => entry.module === module);
      expect(tagged.every(({ endpoint }) => endpoint.events === r)).toBe(true);
    }
    expect(
      endpoints.filter(({ module, endpoint }) => module === "config" && endpoint.events),
    ).toEqual([]);
  });

  it("marks the Wi-Fi password, network keys and revoked API key as secrets", () => {
    const secrets = endpoints.flatMap(({ name, endpoint }) =>
      Object.entries(endpoint.params)
        .filter(([, param]) => param.secret)
        .map(([param]) => `${name}:${param}`),
    );
    expect(secrets.sort()).toEqual(["config.deleteApiKey:key", "config.wifi:password"]);
  });

  it("describes and categorizes every endpoint", () => {
    for (const { name, endpoint } of endpoints) {
      expect(endpoint.description.length, name).toBeGreaterThan(10);
      expect(endpoint.category.length, name).toBeGreaterThan(0);
    }
  });
});
