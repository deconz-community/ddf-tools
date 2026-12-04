/**
 * The gateway endpoints stay faithful to the plugin's C++ dispatch (ADR 0002,
 * « Stratégie de test du client API et du CLI » #165): every endpoint has a
 * route, every route is covered or listed, and every endpoint names the
 * function it mirrors. It reads the `lib/deconz-rest-plugin` submodule at the
 * commit the modules were checked against.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import * as gateway from "../src/gateway/index.js";
import type { EndpointDefinition } from "../src/gateway/index.js";
import {
  checkConformance,
  readPluginDispatch,
  routeFor,
  type CheckedEndpoint,
  type PluginDispatch,
} from "./support/gateway/plugin-routes.ts";
import { EXCLUDED_ROUTES, PENDING_ROUTES } from "./support/gateway/route-lists.ts";

const pluginDir = resolve(import.meta.dirname, "../../../lib/deconz-rest-plugin");
const endpointsDir = resolve(import.meta.dirname, "../src/gateway/endpoints");

/** The plugin commit the endpoint modules were checked against. */
const PLUGIN_COMMIT = "c12ae71";

const modules = {
  config: gateway.config,
  light: gateway.light,
  sensor: gateway.sensor,
  group: gateway.group,
  device: gateway.device,
  ddf: gateway.ddf,
  "alarm-system": gateway.alarmSystem,
  touchlink: gateway.touchlink,
  userparameter: gateway.userparameter,
  capabilities: gateway.capabilities,
  info: gateway.info,
  scene: gateway.scene,
} as Record<string, Record<string, EndpointDefinition>>;

const endpoints: Array<CheckedEndpoint & { module: string; key: string }> = Object.entries(
  modules,
).flatMap(([module, members]) =>
  Object.entries(members).map(([key, endpoint]) => ({
    module,
    key,
    name: `${module}.${key}`,
    method: endpoint.method,
    path: endpoint.path,
  })),
);

const lists = { excluded: EXCLUDED_ROUTES, pending: PENDING_ROUTES };

let dispatch: PluginDispatch;
beforeAll(() => {
  dispatch = readPluginDispatch(pluginDir);
});

describe("gateway conformance with deconz-rest-plugin", () => {
  it("reads the plugin submodule at the commit the modules were checked against", () => {
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: pluginDir, encoding: "utf8" });
    expect(head.trim().startsWith(PLUGIN_COMMIT)).toBe(true);
    for (const module of Object.keys(modules)) {
      const source = readFileSync(resolve(endpointsDir, `${module}.ts`), "utf8");
      expect(source, module).toContain(`\`deconz-rest-plugin\` at \`${PLUGIN_COMMIT}\``);
    }
  });

  it("finds the plugin's routes in its dispatch conditions", () => {
    expect(dispatch.routes.length).toBeGreaterThan(100);
    expect(routeFor(dispatch, "PUT", "/lights/:id/state")?.functions).toEqual(["setLightState"]);
    expect(routeFor(dispatch, "GET", "/lights/new")?.functions).toEqual(["getNewLights"]);
    expect(routeFor(dispatch, "PATCH", "/lights/:id")?.functions).toEqual(["setLightAttributes"]);
  });

  it("matches every endpoint with a route, and every route with an endpoint or a list", () => {
    expect(checkConformance(dispatch, endpoints, lists)).toEqual([]);
  });

  it("fails on an endpoint without a route", () => {
    const fake = { name: "light.fake", method: "GET", path: "/lights/:id/nothing" };
    expect(checkConformance(dispatch, [...endpoints, fake], lists)).toEqual([
      "light.fake (GET /lights/:id/nothing) matches no plugin route.",
    ]);
    const wrongMethod = { name: "light.fake", method: "POST", path: "/lights/:id/state" };
    expect(checkConformance(dispatch, [...endpoints, wrongMethod], lists)).toHaveLength(1);
  });

  it("fails on a route neither covered nor listed", () => {
    const withoutGetLight = endpoints.filter(({ name }) => name !== "light.get");
    expect(checkConformance(dispatch, withoutGetLight, lists)).toEqual([
      "GET /api/*/lights/* (rest_lights.cpp · getLightState) is neither covered by an endpoint nor listed.",
    ]);
  });

  it("fails on a stale or contradictory list entry", () => {
    expect(
      checkConformance(dispatch, endpoints, {
        excluded: {
          ...EXCLUDED_ROUTES,
          "GET /api/*/nowhere": "gone",
          "GET /api/*/lights": "covered",
        },
        pending: PENDING_ROUTES,
      }),
    ).toEqual([
      "GET /api/*/lights is covered by light.list but still listed as excluded or pending.",
      "GET /api/*/nowhere is listed but is not a plugin route.",
    ]);
  });

  it("keeps the exclusions documented and the temporary list separate", () => {
    for (const [route, reason] of Object.entries(EXCLUDED_ROUTES)) {
      expect(reason.length, route).toBeGreaterThan(20);
    }
    for (const ticket of Object.values(PENDING_ROUTES)) {
      expect(["#181", "#182", "#183"]).toContain(ticket);
    }
  });

  it("annotates every endpoint with the plugin file and function it mirrors", () => {
    for (const module of Object.keys(modules)) {
      const source = readFileSync(resolve(endpointsDir, `${module}.ts`), "utf8");
      const annotations = new Map<string, { file: string; fn: string }>();
      for (const match of source.matchAll(/\/\/ (\w+\.cpp) · (\w+)\n(?:export )?const (\w+)/g)) {
        annotations.set(match[3]!, { file: match[1]!, fn: match[2]! });
      }
      for (const match of source.matchAll(/export \{([^}]+)\}/g)) {
        for (const pair of match[1]!.split(",")) {
          const [local, exported] = pair.split(" as ").map((part) => part.trim());
          if (local && exported && annotations.has(local)) {
            annotations.set(exported, annotations.get(local)!);
          }
        }
      }
      for (const endpoint of endpoints.filter((entry) => entry.module === module)) {
        const annotation = annotations.get(endpoint.key);
        expect(
          annotation,
          `${endpoint.name} has no "// file.cpp · function" annotation`,
        ).toBeDefined();
        const route = routeFor(dispatch, endpoint.method, endpoint.path)!;
        expect(route.file, endpoint.name).toBe(annotation!.file);
        expect(route.functions, endpoint.name).toContain(annotation!.fn);
      }
    }
  });
});
