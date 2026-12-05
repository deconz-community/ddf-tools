/**
 * Metadata of the `device`, `ddf`, `alarm-system`, `touchlink`,
 * `userparameter`, `capabilities` and `info` modules, and of the keyless
 * backup upload.
 */
import { describe, expect, it } from "vite-plus/test";
import * as gateway from "../src/gateway/index.js";
import type { EndpointDefinition } from "../src/gateway/index.js";

const modules = {
  device: gateway.device,
  ddf: gateway.ddf,
  "alarm-system": gateway.alarmSystem,
  touchlink: gateway.touchlink,
  userparameter: gateway.userparameter,
  capabilities: gateway.capabilities,
  info: gateway.info,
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

describe("gateway endpoint metadata, devices to info", () => {
  it("keeps the keyless backup upload out of generated interfaces", () => {
    expect(gateway.config.uploadBackup.internal).toBe(true);
    expect(named((endpoint) => endpoint.internal === true)).toEqual([]);
  });

  it("marks the touchlink reset, the deletions and the device removal as destructive, and nothing else", () => {
    expect(named((endpoint) => endpoint.destructive)).toEqual([
      "alarm-system.removeDevice",
      "touchlink.reset",
      "userparameter.delete",
    ]);
    expect(endpoints.filter(({ endpoint }) => typeof endpoint.destructive !== "boolean")).toEqual(
      [],
    );
  });

  it("names a device by its uniqueid, resolvable as a device", () => {
    for (const { name, endpoint } of endpoints.filter(({ module }) => module === "device")) {
      if (!endpoint.path.includes(":uniqueid")) continue;
      const uniqueid = endpoint.params.uniqueid;
      if (name === "device.introspectItem") continue; // a sensor's uniqueid
      expect(uniqueid?.resource, name).toBe("device");
      expect(uniqueid?.knownParam, name).toBe("device/uniqueid");
    }
  });

  it("names an alarm system by its id, resolvable as an alarm system", () => {
    for (const { name, endpoint } of endpoints.filter(({ module }) => module === "alarm-system")) {
      if (!endpoint.path.includes(":id")) continue;
      expect(endpoint.params.id?.resource, name).toBe("alarmsystem");
    }
  });

  it("tags the alarm system module with the resource of its events", () => {
    expect(named((endpoint) => endpoint.events === "alarmsystems")).toEqual(
      named(() => true).filter((name) => name.startsWith("alarm-system.")),
    );
  });

  it("marks the PIN codes and the install code as secrets", () => {
    const secrets = endpoints.flatMap(({ name, endpoint }) =>
      Object.entries(endpoint.params)
        .filter(([, param]) => param.secret)
        .map(([param]) => `${name}:${param}`),
    );
    expect(secrets.sort()).toEqual([
      "alarm-system.armAway:code0",
      "alarm-system.armNight:code0",
      "alarm-system.armStay:code0",
      "alarm-system.disarm:code0",
      "alarm-system.setConfig:code0",
      "device.setInstallCode:installcode",
    ]);
  });

  it("describes and categorizes every endpoint", () => {
    for (const { name, endpoint } of endpoints) {
      expect(endpoint.description.length, name).toBeGreaterThan(10);
      expect(endpoint.category.length, name).toBeGreaterThan(0);
    }
  });
});
