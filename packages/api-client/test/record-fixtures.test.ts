import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { main } from "../scripts/record-fixtures/cli.ts";
import {
  COLLECTIONS,
  readOnlyFetch,
  recordFixtures,
  RECORD_ACCEPT,
  websocketUrlFor,
} from "../scripts/record-fixtures/record.ts";
import { createFakePlugin, FAKE_API_KEY, type FakePlugin } from "./support/gateway/fake-plugin.ts";
import { loadFixture } from "./support/gateway/fixture.ts";
import { minimalFixture } from "./support/gateway/minimal-fixture.ts";

const url = "http://gateway.test:80";

/** A fetch that records every request, then lets the fake plugin answer it. */
function recorder(plugin: FakePlugin) {
  const requests: Request[] = [];
  const fetch = (async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return plugin.fetch(request);
  }) as typeof globalThis.fetch;
  return { requests, fetch };
}

/** The fake plugin's `WebSocket`, replaying the fixture's events once open. */
function replayingWebSocket(plugin: FakePlugin, urls: string[] = []) {
  return class extends plugin.WebSocket {
    constructor(socketUrl: string | URL) {
      super(socketUrl);
      urls.push(String(socketUrl));
      this.addEventListener("open", () => plugin.replayEvents());
    }
  } as typeof globalThis.WebSocket;
}

async function* stdin(text: string) {
  yield new TextEncoder().encode(text);
}

function output() {
  let text = "";
  return {
    write: (chunk: string) => (text += chunk),
    get text() {
      return text;
    },
  };
}

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
async function tempDir() {
  const directory = await mkdtemp(join(tmpdir(), "record-fixtures-"));
  directories.push(directory);
  return directory;
}

describe("record-fixtures: read only", () => {
  it("refuses any method other than GET, before sending", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const { requests, fetch } = recorder(plugin);
    const guarded = readOnlyFetch(fetch);
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "put"]) {
      await expect(
        guarded(`${url}/api/${FAKE_API_KEY}/lights`, { method }),
        method,
      ).rejects.toThrow(/only reads/);
      await expect(guarded(new Request(`${url}/api`, { method }))).rejects.toThrow(/only reads/);
    }
    expect(requests).toEqual([]);
    expect((await guarded(`${url}/api/config`)).status).toBe(200);
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  it("only sends GET requests, all with the ddel v1.1 Accept header", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const { requests, fetch } = recorder(plugin);
    await recordFixtures({ url, apiKey: FAKE_API_KEY, fetch, eventsDuration: 0 });
    expect(requests.length).toBeGreaterThan(COLLECTIONS.length);
    expect(new Set(requests.map((request) => request.method))).toEqual(new Set(["GET"]));
    expect(new Set(requests.map((request) => request.headers.get("accept")))).toEqual(
      new Set([RECORD_ACCEPT]),
    );
  });
});

describe("record-fixtures: what it reads", () => {
  it("reads each scene of each group, for scene.get", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const fixture = await recordFixtures({
      url,
      apiKey: FAKE_API_KEY,
      fetch: plugin.fetch,
      eventsDuration: 0,
    });
    const expected = minimalFixture().resources;
    expect(fixture.resources["/groups/1/scenes/1"]).toEqual(expected["/groups/1/scenes/1"]);
  });

  it("reads the basic config without a key, every collection, the scenes of each group and each device", async () => {
    // A gateway without alarm systems nor capabilities.
    const base = minimalFixture();
    delete base.resources["/alarmsystems"];
    delete base.resources["/capabilities"];
    const plugin = createFakePlugin({ fixture: base });
    const { requests, fetch } = recorder(plugin);
    const fixture = await recordFixtures({ url, apiKey: FAKE_API_KEY, fetch, eventsDuration: 0 });

    const paths = requests.map((request) => decodeURIComponent(new URL(request.url).pathname));
    expect(paths[0]).toBe("/api/config");
    for (const path of ["/config", ...COLLECTIONS, "/groups/1/scenes", "/ddf/descriptors"]) {
      expect(paths, path).toContain(`/api/${FAKE_API_KEY}${path}`);
    }
    for (const device of minimalFixture().resources["/devices"] as string[]) {
      expect(paths).toContain(`/api/${FAKE_API_KEY}/devices/${device}`);
    }

    expect(fixture.basicConfig).toEqual(minimalFixture().basicConfig);
    const expected = minimalFixture().resources;
    expect(fixture.resources["/lights"]).toEqual(expected["/lights"]);
    expect(fixture.resources["/groups/1/scenes"]).toEqual(expected["/groups/1/scenes"]);
    expect(fixture.resources["/devices/00:17:88:00:00:00:00:02"]).toEqual(
      expected["/devices/00:17:88:00:00:00:00:02"],
    );
    // What the gateway does not have is listed, not recorded.
    expect(fixture.meta.unavailable).toMatchObject({ "/alarmsystems": 404, "/capabilities": 404 });
    expect(fixture.resources).not.toHaveProperty("/alarmsystems");
  });

  it("follows the pages of /ddf/descriptors", async () => {
    const base = minimalFixture();
    base.resources["/ddf/descriptors"] = { descriptors: { a: {} }, next: 2 };
    base.resources["/ddf/descriptors?next=2"] = { descriptors: { b: {} } };
    const plugin = createFakePlugin({ fixture: base });
    const fixture = await recordFixtures({
      url,
      apiKey: FAKE_API_KEY,
      fetch: plugin.fetch,
      eventsDuration: 0,
    });
    expect(fixture.resources["/ddf/descriptors?next=2"]).toEqual({ descriptors: { b: {} } });
  });

  it("records the firmware and plugin versions", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const fixture = await recordFixtures({
      url,
      apiKey: FAKE_API_KEY,
      fetch: plugin.fetch,
      eventsDuration: 0,
      now: () => new Date("2026-12-02T00:00:00Z"),
    });
    expect(fixture.meta).toMatchObject({
      firmware: "0x26780700",
      plugin: "2.28.1",
      apiversion: "1.16.0",
      accept: RECORD_ACCEPT,
      recordedAt: "2026-12-02T00:00:00.000Z",
      eventsDuration: 0,
    });
  });

  it("records websocket events for the given duration", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    const urls: string[] = [];
    const fixture = await recordFixtures({
      url,
      apiKey: FAKE_API_KEY,
      fetch: plugin.fetch,
      WebSocket: replayingWebSocket(plugin, urls),
      eventsDuration: 0.05,
    });
    expect(urls).toEqual(["ws://gateway.test:443"]);
    expect(fixture.events.map((event) => event.message)).toEqual(
      minimalFixture().events.map((event) => event.message),
    );
    expect(fixture.events[0]?.at).toBeGreaterThanOrEqual(0);
    expect(plugin.sockets[0]?.readyState).toBe(WebSocket.CLOSED);
  });

  it("deduces the websocket URL like the gateway client", () => {
    const config = { websocketport: 443, websocketport_wss: 8443 };
    expect(websocketUrlFor("http://10.0.0.2:80", config)).toBe("ws://10.0.0.2:443");
    expect(websocketUrlFor("https://deconz.example", config)).toBe("wss://deconz.example:8443");
    expect(() => websocketUrlFor("https://deconz.example", { websocketport: 443 })).toThrow(
      /--websocket-url/,
    );
  });

  it("fails on a rejected API key", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    await expect(
      recordFixtures({ url, apiKey: "WRONGKEY00", fetch: plugin.fetch, eventsDuration: 0 }),
    ).rejects.toThrow(/API key was rejected/);
  });
});

describe("record-fixtures: command", () => {
  it("reads the API key on stdin only", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    for (const argv of [
      ["--url", url],
      ["--url", url, "--api-key", FAKE_API_KEY],
      ["--url", url, `--api-key=${FAKE_API_KEY}`],
    ]) {
      const { requests, fetch } = recorder(plugin);
      const stderr = output();
      const code = await main(argv, {
        stdin: stdin(FAKE_API_KEY),
        stdout: output(),
        stderr,
        fetch,
      });
      expect(code, argv.join(" ")).toBe(2);
      expect(stderr.text).toMatch(/--api-key-stdin/);
      expect(requests).toEqual([]);
    }
  });

  it("refuses an empty stdin", async () => {
    const stderr = output();
    const code = await main(["--url", url, "--api-key-stdin"], {
      stdin: stdin("  \n"),
      stdout: output(),
      stderr,
    });
    expect(code).toBe(2);
    expect(stderr.text).toMatch(/no API key on stdin/);
  });

  it("writes an anonymized fixture, with its versions, that the fake plugin loads", async () => {
    const out = await tempDir();
    const source = minimalFixture();
    const plugin = createFakePlugin({ fixture: source });
    const stderr = output();
    const code = await main(
      ["--url", url, "--api-key-stdin", "--events-duration", "0.05", "--out", out],
      {
        stdin: stdin(`${FAKE_API_KEY}\n`),
        stdout: output(),
        stderr,
        fetch: plugin.fetch,
        WebSocket: replayingWebSocket(plugin),
      },
    );
    expect(code, stderr.text).toBe(0);
    expect((await readdir(out)).sort()).toEqual(["events.json", "meta.json", "resources.json"]);

    const meta = JSON.parse(await readFile(join(out, "meta.json"), "utf8"));
    expect(meta).toMatchObject({ firmware: "0x26780700", plugin: "2.28.1", eventsDuration: 0.05 });
    expect(stderr.text).toContain("firmware 0x26780700, plugin 2.28.1");

    const fixture = await loadFixture(out);
    expect(fixture.events).toHaveLength(source.events.length);
    // The bridge ID is anonymized, and stays consistent between the basic and full config.
    expect(fixture.basicConfig.bridgeid).not.toBe(source.basicConfig.bridgeid);
    const replay = createFakePlugin({ fixture });
    const basic = await (await replay.fetch(`${url}/api/config`)).json();
    const full = await (await replay.fetch(`${url}/api/${FAKE_API_KEY}/config`)).json();
    expect(basic.bridgeid).toBe(full.bridgeid);
    expect(Object.keys(full.whitelist)).toHaveLength(1);
  });

  it("exits with 1 and a message when the gateway cannot be read", async () => {
    const stderr = output();
    const fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof globalThis.fetch;
    const code = await main(["--url", url, "--api-key-stdin", "--events-duration", "0"], {
      stdin: stdin(FAKE_API_KEY),
      stdout: output(),
      stderr,
      fetch,
    });
    expect(code).toBe(1);
    expect(stderr.text).toMatch(/fetch failed/);
  });
});
