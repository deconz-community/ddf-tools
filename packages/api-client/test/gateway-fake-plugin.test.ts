import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  createFakePlugin,
  deconzError,
  FAKE_API_KEY,
  type FakePlugin,
} from "./support/gateway/fake-plugin.ts";
import { loadFixture, serializeFixture } from "./support/gateway/fixture.ts";
import { MINIMAL_BRIDGE_ID, minimalFixture } from "./support/gateway/minimal-fixture.ts";

const baseUrl = "http://gateway.test";

function send(plugin: FakePlugin, method: string, path: string, init: RequestInit = {}) {
  return plugin.fetch(`${baseUrl}${path}`, { method, ...init });
}

const api = (path: string) => `/api/${FAKE_API_KEY}${path}`;

function nextMessage(socket: WebSocket): Promise<unknown> {
  return new Promise((resolve) => {
    socket.addEventListener("message", (event) => resolve(JSON.parse(event.data)), { once: true });
  });
}

async function openSocket(plugin: FakePlugin, url = "ws://gateway.test:443") {
  const socket = new plugin.WebSocket(url);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  return socket;
}

describe("fake plugin: reads", () => {
  it("serves a resource collection and one of its items from the fixture", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });

    const lights = await send(plugin, "GET", api("/lights"));
    expect(lights.status).toBe(200);
    expect(lights.headers.get("content-type")).toBe("application/json");
    expect(Object.keys(await lights.json())).toEqual(["1", "2"]);

    const light = await send(plugin, "GET", api("/lights/2"));
    expect(await light.json()).toMatchObject({ name: "Ceiling", state: { on: false } });

    const scenes = await send(plugin, "GET", api("/groups/1/scenes"));
    expect(await scenes.json()).toEqual({
      "1": { name: "Evening", lights: ["2"], transitiontime: 10 },
    });
  });

  it("serves the full state on GET /api/<key>", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const state = await (await send(plugin, "GET", api(""))).json();
    expect(Object.keys(state).sort()).toEqual(
      ["config", "groups", "lights", "resourcelinks", "rules", "schedules", "sensors"].sort(),
    );
    expect(state.config.bridgeid).toBe(MINIMAL_BRIDGE_ID);
  });

  it("loads a fixture directory written in the record-fixtures layout", async () => {
    const directory = await mkdtemp(join(tmpdir(), "fake-plugin-"));
    try {
      for (const [name, content] of Object.entries(serializeFixture(minimalFixture()))) {
        await writeFile(join(directory, name), content);
      }
      const plugin = createFakePlugin({ fixture: await loadFixture(directory) });
      expect(await (await send(plugin, "GET", api("/sensors/2"))).json()).toMatchObject({
        name: "Motion",
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("leaves the fixture it was given untouched", async () => {
    const fixture = minimalFixture();
    const plugin = createFakePlugin({ fixture });
    await send(plugin, "PUT", api("/lights/2/state"), { body: JSON.stringify({ on: true }) });
    expect(fixture).toEqual(minimalFixture());
  });
});

describe("fake plugin: errors", () => {
  it("answers an unknown resource with 404 and an error array (type 3)", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "GET", api("/lights/99"));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual([
      {
        error: {
          type: 3,
          address: "/lights/99",
          description: "resource, /lights/99, not available",
        },
      },
    ]);
  });

  it("answers an unsupported method with 404 and an error array (type 4)", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "POST", api("/lights/2/state"));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual([
      {
        error: {
          type: 4,
          address: "/lights/2/state",
          description: "method, POST, not available for resource, /lights/2/state",
        },
      },
    ]);
  });

  it("answers a body that is not JSON with 400 and error type 2", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "PUT", api("/lights/2/state"), { body: "{on:" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual([
      {
        error: {
          type: 2,
          address: "/lights/2/state",
          description: "body contains invalid JSON",
        },
      },
    ]);
  });

  it("HTML-escapes the address and description, as the plugin does", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "GET", api("/lights/a&b"));
    const [{ error }] = await response.json();
    expect(error.address).toBe("/lights/a&amp;b");
  });

  it("matches the raw path, as the plugin does: an encoded segment is not decoded", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "GET", api("/lights/%31"));
    const [{ error }] = await response.json();
    expect(error.address).toBe("/lights/%31");
  });
});

describe("fake plugin: without a valid API key", () => {
  it("serves the basic config on GET /api/config, with the bridge ID", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "GET", "/api/config");
    expect(response.status).toBe(200);
    const config = await response.json();
    expect(config).toMatchObject({ bridgeid: MINIMAL_BRIDGE_ID, modelid: "deCONZ" });
    // The websocket ports are only in the authenticated config (`rest_configuration.cpp · configToMap`).
    expect(config).not.toHaveProperty("websocketport");
    expect(config).not.toHaveProperty("whitelist");
  });

  it("serves the basic config on GET /api/<invalid key>/config too", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const config = await (await send(plugin, "GET", "/api/nope/config")).json();
    expect(config).toEqual(minimalFixture().basicConfig);
  });

  it("gives the websocket ports in the authenticated config", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const config = await (await send(plugin, "GET", api("/config"))).json();
    expect(config).toMatchObject({ websocketport: 443, websocketport_wss: 8443 });
  });

  it("answers anything else with 403 and error type 1", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    for (const path of ["/api/nope/lights", "/api/nope", "/api/nope/config/whitelist"]) {
      const response = await send(plugin, "GET", path);
      expect(response.status, path).toBe(403);
      const resource = path.slice("/api/nope".length) || "/";
      expect(await response.json(), path).toEqual([
        { error: { type: 1, address: resource, description: "unauthorized user" } },
      ]);
    }
  });

  it("accepts the API keys of the fixture's whitelist and the ones it is given", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture(), apiKeys: ["OTHERKEY01"] });
    for (const key of ["0000000001", "OTHERKEY01", FAKE_API_KEY]) {
      expect((await send(plugin, "GET", `/api/${key}/lights`)).status, key).toBe(200);
    }
  });
});

describe("fake plugin: Hue-style writes", () => {
  it("applies a PUT in memory and answers one success per key", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "PUT", api("/lights/2/state"), {
      body: JSON.stringify({ on: true, bri: 200 }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { success: { "/lights/2/state/on": true } },
      { success: { "/lights/2/state/bri": 200 } },
    ]);
    const light = await (await send(plugin, "GET", api("/lights/2"))).json();
    expect(light.state).toMatchObject({ on: true, bri: 200 });
    expect(plugin.get("/lights/2/state")).toMatchObject({ on: true, bri: 200 });
  });

  it("accepts PATCH like PUT", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "PATCH", api("/lights/2"), {
      body: JSON.stringify({ name: "Desk" }),
    });
    expect(await response.json()).toEqual([{ success: { "/lights/2/name": "Desk" } }]);
  });

  it("mixes successes and type 6 errors on unknown keys", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "PUT", api("/lights/2/state"), {
      body: JSON.stringify({ on: true, nope: 1 }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { success: { "/lights/2/state/on": true } },
      {
        error: {
          type: 6,
          address: "/lights/2/state/nope",
          description: "parameter, nope, not available",
        },
      },
    ]);
  });

  it("answers 400 when no key could be applied", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "PUT", api("/lights/2/state"), {
      body: JSON.stringify({ nope: 1 }),
    });
    expect(response.status).toBe(400);
  });

  it("silently ignores unknown keys on /config, as the plugin does", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const response = await send(plugin, "PUT", api("/config"), {
      body: JSON.stringify({ name: "Home", nope: 1 }),
    });
    expect(await response.json()).toEqual([{ success: { "/config/name": "Home" } }]);
  });
});

describe("fake plugin: websocket events", () => {
  it("emits the changed event of a write to every open socket", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const socket = await openSocket(plugin);
    const message = nextMessage(socket);
    await send(plugin, "PUT", api("/lights/2/state"), { body: JSON.stringify({ on: true }) });
    expect(await message).toEqual({
      t: "event",
      e: "changed",
      r: "lights",
      id: "2",
      uniqueid: "00:17:88:00:00:00:00:02-0b",
      state: { on: true },
    });
  });

  it("emits attribute changes under attr, and no uniqueid for groups", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const socket = await openSocket(plugin);
    const message = nextMessage(socket);
    await send(plugin, "PUT", api("/groups/1"), { body: JSON.stringify({ name: "Lounge" }) });
    expect(await message).toEqual({
      t: "event",
      e: "changed",
      r: "groups",
      id: "1",
      attr: { name: "Lounge" },
    });
  });

  it("emits nothing for a write that failed", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const socket = await openSocket(plugin);
    const received: unknown[] = [];
    socket.addEventListener("message", (event) => received.push(event.data));
    await send(plugin, "PUT", api("/lights/2/state"), { body: JSON.stringify({ nope: 1 }) });
    await send(plugin, "PUT", api("/config"), { body: JSON.stringify({ name: "Home" }) });
    expect(received).toEqual([]);
  });

  it("replays the fixture's events and pushes arbitrary messages", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const socket = await openSocket(plugin);
    const received: string[] = [];
    socket.addEventListener("message", (event) => received.push(event.data));
    plugin.replayEvents();
    plugin.emit("not json");
    expect(received.map((data) => (data === "not json" ? data : JSON.parse(data)))).toEqual([
      minimalFixture().events[0]?.message,
      "not json",
    ]);
  });

  it("exposes the sockets it opened and closes them on demand", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const socket = await openSocket(plugin, "wss://gateway.test:8443");
    expect(plugin.sockets.map((s) => s.url)).toEqual(["wss://gateway.test:8443"]);
    const closed = new Promise<CloseEvent>((resolve) =>
      socket.addEventListener("close", (event) => resolve(event as CloseEvent), { once: true }),
    );
    plugin.closeSockets(1006);
    expect((await closed).code).toBe(1006);
    expect(socket.readyState).toBe(WebSocket.CLOSED);
  });

  it("supports the on* handler properties", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const socket = new plugin.WebSocket("ws://gateway.test:443");
    const messages: string[] = [];
    await new Promise<void>((resolve) => {
      socket.onopen = () => resolve();
    });
    socket.onmessage = (event) => messages.push(event.data);
    plugin.emit({ t: "event" });
    expect(messages).toEqual(['{"t":"event"}']);
    socket.close();
    expect(socket.readyState).toBe(WebSocket.CLOSED);
  });
});

describe("fake plugin: ETag", () => {
  for (const path of [
    "",
    "/config",
    "/lights",
    "/lights/2",
    "/groups",
    "/groups/1",
    "/sensors",
    "/sensors/1",
  ]) {
    it(`answers 304 on a matching If-None-Match for GET /api/<key>${path}`, async () => {
      const plugin = createFakePlugin({ fixture: minimalFixture() });
      const first = await send(plugin, "GET", api(path));
      const etag = first.headers.get("etag");
      expect(etag).toMatch(/^"[0-9a-f]{32}"$/);

      const second = await send(plugin, "GET", api(path), { headers: { "If-None-Match": etag! } });
      expect(second.status).toBe(304);
      expect(second.headers.get("etag")).toBe(etag);
      expect(await second.text()).toBe("");
    });
  }

  it("supports ETag on the basic config too", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const etag = (await send(plugin, "GET", "/api/config")).headers.get("etag")!;
    const response = await send(plugin, "GET", "/api/config", {
      headers: { "If-None-Match": etag },
    });
    expect(response.status).toBe(304);
  });

  it("changes the ETag after a write, and answers 200 to the old one", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const etag = (await send(plugin, "GET", api("/lights"))).headers.get("etag")!;
    await send(plugin, "PUT", api("/lights/2/state"), { body: JSON.stringify({ on: true }) });
    const response = await send(plugin, "GET", api("/lights"), {
      headers: { "If-None-Match": etag },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).not.toBe(etag);
  });

  it("does not depend on the Accept version", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const v1 = await send(plugin, "GET", api("/config"));
    const v3 = await send(plugin, "GET", api("/config"), {
      headers: { Accept: "application/vnd.ddel.v3" },
    });
    expect(v1.headers.get("etag")).toBe(v3.headers.get("etag"));
  });

  it("sends no ETag on resources the plugin does not tag", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    expect((await send(plugin, "GET", api("/rules"))).headers.get("etag")).toBeNull();
  });
});

describe("fake plugin: Accept: application/vnd.ddel.vX", () => {
  const ddelOnly = ["permitjoin", "otaustate", "groupdelay", "updatechannel", "runmode"];

  async function config(plugin: FakePlugin, accept?: string) {
    const headers: Record<string, string> = accept ? { Accept: accept } : {};
    return (await send(plugin, "GET", api("/config"), { headers })).json();
  }

  it("leaves out the Phoscon fields of /config without a ddel Accept header", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    for (const accept of [undefined, "*/*", "application/json"]) {
      const body = await config(plugin, accept);
      for (const field of ddelOnly) expect(body, `${accept} ${field}`).not.toHaveProperty(field);
    }
  });

  it("includes them from application/vnd.ddel.v1, including the old spellings", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    for (const accept of [
      "application/vnd.ddel.v1",
      "vnd.ddel.v1.1",
      "application/vnd.ddel.v1.1",
      "application/vnd.ddel.v2",
      "application/vnd.ddel.v3",
    ]) {
      const body = await config(plugin, accept);
      for (const field of ddelOnly) expect(body, `${accept} ${field}`).toHaveProperty(field);
    }
  });

  it("applies the version to the full state as well", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const state = await (await send(plugin, "GET", api(""))).json();
    expect(state.config).not.toHaveProperty("permitjoin");
    expect(state.groups["1"]).not.toHaveProperty("multideviceids");
  });

  it("drops hascolor, ctmax, ctmin and colorcapabilities from lights in v3", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const headers = { Accept: "application/vnd.ddel.v3" };
    const light = await (await send(plugin, "GET", api("/lights/2"), { headers })).json();
    for (const field of ["hascolor", "ctmax", "ctmin", "colorcapabilities"]) {
      expect(light).not.toHaveProperty(field);
    }
    const v11 = await (
      await send(plugin, "GET", api("/lights/2"), {
        headers: { Accept: "application/vnd.ddel.v1.1" },
      })
    ).json();
    expect(v11).toMatchObject({ hascolor: true, ctmax: 500 });
  });

  it("adds _links.self.href to lights from v2", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const headers = { Accept: "application/vnd.ddel.v2" };
    const lights = await (await send(plugin, "GET", api("/lights"), { headers })).json();
    expect(lights["2"]._links).toEqual({
      self: { href: `/api/${FAKE_API_KEY}/lights/00:17:88:00:00:00:00:02-0b` },
    });
  });
});

describe("fake plugin: Hue/Echo mode", () => {
  for (const mode of ["hue", "echo"] as const) {
    it(`rewrites every non-200 status to 200 in ${mode} mode, body unchanged`, async () => {
      const plugin = createFakePlugin({ fixture: minimalFixture(), mode });
      const response = await send(plugin, "GET", api("/lights/99"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([
        {
          error: {
            type: 3,
            address: "/lights/99",
            description: "resource, /lights/99, not available",
          },
        },
      ]);
    });
  }

  it("can be switched on and off by a test", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    expect((await send(plugin, "GET", api("/lights/99"))).status).toBe(404);
    plugin.mode = "hue";
    expect((await send(plugin, "GET", api("/lights/99"))).status).toBe(200);
    plugin.mode = "normal";
    expect((await send(plugin, "GET", api("/lights/99"))).status).toBe(404);
  });

  it("rewrites a 304 as well", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture(), mode: "hue" });
    const etag = (await send(plugin, "GET", api("/lights"))).headers.get("etag")!;
    const response = await send(plugin, "GET", api("/lights"), {
      headers: { "If-None-Match": etag },
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it("does not apply to requests without a valid key, whose mode is always normal", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture(), mode: "hue" });
    expect((await send(plugin, "GET", "/api/nope/lights")).status).toBe(403);
  });
});

describe("fake plugin: extra routes", () => {
  it("lets a test add a route, which runs before the built-in ones", async () => {
    const plugin = createFakePlugin({
      fixture: minimalFixture(),
      routes: [
        {
          method: "POST",
          path: "/lights",
          handle: ({ plugin }) =>
            plugin.json([{ success: { "/lights": "Searching for new devices" } }]),
        },
        {
          method: "GET",
          path: "/lights/:id",
          handle: ({ params, plugin }) =>
            params.id === "42"
              ? plugin.json([deconzError(3, "/lights/42", "custom")], 404)
              : undefined,
        },
      ],
    });
    expect(await (await send(plugin, "POST", api("/lights"))).json()).toEqual([
      { success: { "/lights": "Searching for new devices" } },
    ]);
    expect((await send(plugin, "GET", api("/lights/42"))).status).toBe(404);
    // `undefined` falls through to the built-in handling.
    expect((await send(plugin, "GET", api("/lights/2"))).status).toBe(200);
  });
});

describe("fake plugin: review fixes", () => {
  it("rejects a request whose signal is already aborted, without applying it", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const controller = new AbortController();
    controller.abort();
    await expect(
      send(plugin, "PUT", api("/lights/2/state"), {
        body: JSON.stringify({ on: true }),
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(plugin.get("/lights/2/state")).toMatchObject({ on: false });
  });

  it("shows a config write in the basic config too, with a new ETag", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const etag = (await send(plugin, "GET", "/api/config")).headers.get("etag")!;
    await send(plugin, "PUT", api("/config"), { body: JSON.stringify({ name: "Home" }) });
    for (const path of ["/api/config", "/api/nope/config"]) {
      const response = await send(plugin, "GET", path, { headers: { "If-None-Match": etag } });
      expect(response.status, path).toBe(200);
      expect((await response.json()).name, path).toBe("Home");
    }
  });

  it("matches extra routes on the path without its query string", async () => {
    const fixture = minimalFixture();
    fixture.resources["/ddf/descriptors?next=2"] = { descriptors: {} };
    const seen: Array<{ path: string; id?: string }> = [];
    const plugin = createFakePlugin({
      fixture,
      routes: [
        {
          method: "GET",
          path: "/ddf/descriptors",
          handle: ({ path }) => void seen.push({ path }),
        },
        {
          method: "GET",
          path: "/lights/:id",
          handle: ({ path, params }) => void seen.push({ path, id: params.id }),
        },
      ],
    });
    expect((await send(plugin, "GET", api("/ddf/descriptors?next=2"))).status).toBe(200);
    expect((await send(plugin, "GET", api("/lights/2?x=1"))).status).toBe(200);
    expect(seen).toEqual([{ path: "/ddf/descriptors" }, { path: "/lights/2", id: "2" }]);
  });
});
