import * as gateway from "@deconz-community/api-client/gateway";
import { describe, expect, it } from "vite-plus/test";
import { explorerEndpoints, findExplorerEndpoint, paramInput } from "./gateway-explorer";

describe("REST explorer endpoints", () => {
  it("lists the routes of every /gateway module, scenes, rules, schedules and touchlink included", () => {
    const ids = explorerEndpoints().map((entry) => entry.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        "config.get",
        "light.list",
        "scene.list",
        "rule.list",
        "schedule.list",
        "touchlink.scan",
        "ddf.uploadBundle",
        "device.setDdfPolicy",
      ]),
    );
  });

  it("never lists an internal endpoint", () => {
    const entries = explorerEndpoints();

    expect(entries.some((entry) => entry.endpoint.internal)).toBe(false);
    // Known internal endpoints: API key handling and backup upload have their own screens.
    const ids = entries.map((entry) => entry.id);
    expect(ids).not.toContain("config.createApiKey");
    expect(ids).not.toContain("config.getChallenge");
    expect(ids).not.toContain("config.deleteApiKey");
    expect(ids).not.toContain("config.uploadBackup");
  });

  it("lists each non-internal endpoint exactly once", () => {
    const entries = explorerEndpoints();
    const listed = new Set(entries.map((entry) => entry.endpoint));

    expect(listed.size).toBe(entries.length);
    expect(listed.has(gateway.scene.recall)).toBe(true);
    expect(listed.has(gateway.config.createApiKey)).toBe(false);
  });

  it("finds an endpoint back from its id, and nothing for an unknown or internal id", () => {
    expect(findExplorerEndpoint("ddf.uploadBundle")?.endpoint).toBe(gateway.ddf.uploadBundle);
    expect(findExplorerEndpoint("nope.nothing")).toBeUndefined();
    expect(findExplorerEndpoint("config.createApiKey")).toBeUndefined();
  });
});

describe("REST explorer parameter inputs", () => {
  it("picks a file input for multipart fields", () => {
    expect(paramInput(gateway.ddf.uploadBundle.params.data)).toEqual({ kind: "file" });
  });

  it("picks text, number and boolean inputs from the schema, optional or not", () => {
    expect(paramInput(gateway.config.update.params.name)).toEqual({ kind: "text" });
    expect(paramInput(gateway.ddf.descriptors.params.next)).toEqual({ kind: "number" });
    expect(paramInput(gateway.sensor.create.params.recycle)).toEqual({ kind: "boolean" });
  });

  it("offers the values of an enum", () => {
    expect(paramInput(gateway.device.setDdfPolicy.params.policy)).toEqual({
      kind: "select",
      options: ["latest_prefer_stable", "latest", "pin", "raw_json"],
    });
  });

  it("falls back to the JSON editor for objects and lists", () => {
    expect(paramInput(gateway.sensor.create.params.state)).toEqual({ kind: "json" });
  });
});
