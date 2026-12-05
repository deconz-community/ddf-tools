import { describe, expect, it } from "vite-plus/test";
import {
  createGatewayClient,
  gatewayEventSchema,
  light,
  type GatewayEventMessage,
} from "../src/gateway/index.js";
import { fakeGateway } from "./support/gateway/client.ts";
import { createFakePlugin, FAKE_API_KEY } from "./support/gateway/fake-plugin.ts";
import { minimalFixture } from "./support/gateway/minimal-fixture.ts";

/** Waits until the client opened its websocket on the fake plugin. */
async function opened(plugin: { sockets: readonly WebSocket[] }) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const socket = plugin.sockets.at(-1);
    if (socket?.readyState === 1) return socket;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("The client never opened its websocket.");
}

async function take(iterator: AsyncIterator<GatewayEventMessage>, count: number) {
  const messages: GatewayEventMessage[] = [];
  while (messages.length < count) {
    const next = await iterator.next();
    if (next.done) break;
    messages.push(next.value);
  }
  return messages;
}

describe("gateway events", () => {
  it("yields the gateway's events, validated", async () => {
    const { client, plugin } = fakeGateway();
    const iterator = client.events()[Symbol.asyncIterator]();
    const first = iterator.next();
    await opened(plugin);
    plugin.replayEvents();
    const [message] = [await first];
    expect(message!.value).toMatchObject({
      valid: true,
      event: { t: "event", e: "changed", r: "sensors" },
    });
    await iterator.return?.();
  });

  it("yields the event of a write made through the client", async () => {
    const { client, plugin } = fakeGateway();
    const iterator = client.events()[Symbol.asyncIterator]();
    const next = iterator.next();
    await opened(plugin);
    await client.request(light.setState, { id: "2", on: true });
    expect((await next).value).toEqual({
      valid: true,
      event: {
        t: "event",
        e: "changed",
        r: "lights",
        id: "2",
        uniqueid: "00:17:88:00:00:00:00:02-0b",
        state: { on: true },
      },
    });
    await iterator.return?.();
  });

  it("validates scene-called with its group, and passes other messages through as not valid", async () => {
    const { client, plugin } = fakeGateway();
    const iterator = client.events()[Symbol.asyncIterator]();
    const messages = take(iterator, 3);
    await opened(plugin);
    plugin.emit({ t: "event", e: "scene-called", r: "scenes", gid: "1", scid: "1" });
    const unknown = { t: "event", e: "changed", r: "spaceships", id: "1", state: { warp: 9 } };
    plugin.emit(unknown);
    plugin.emit("not json");
    expect(await messages).toEqual([
      { valid: true, event: { t: "event", e: "scene-called", r: "scenes", gid: "1", scid: "1" } },
      { valid: false, raw: unknown },
      { valid: false, raw: "not json" },
    ]);
    await iterator.return?.();
  });

  it("ends the iteration when the connection closes, without reconnecting", async () => {
    const { client, plugin } = fakeGateway();
    const iterator = client.events()[Symbol.asyncIterator]();
    const next = iterator.next();
    await opened(plugin);
    plugin.closeSockets(1006);
    expect(await next).toEqual({ done: true, value: undefined });
    expect(plugin.sockets).toHaveLength(1);
  });

  it("closes the websocket when the consumer stops", async () => {
    const { client, plugin } = fakeGateway();
    const iterator = client.events()[Symbol.asyncIterator]();
    const next = iterator.next();
    const socket = await opened(plugin);
    plugin.replayEvents();
    await next;
    await iterator.return?.();
    expect(socket.readyState).toBe(3);
  });

  it("ends on abort", async () => {
    const { client, plugin } = fakeGateway();
    const controller = new AbortController();
    const iterator = client.events({ signal: controller.signal })[Symbol.asyncIterator]();
    const next = iterator.next();
    const socket = await opened(plugin);
    controller.abort();
    expect(await next).toEqual({ done: true, value: undefined });
    expect(socket.readyState).toBe(3);
  });

  it("ends on abort without waiting for the server to answer the close", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    class Lingering extends plugin.WebSocket {
      // Like a real socket, close() only starts the closing handshake: no close event until the server answers.
      override close() {
        (this as { readyState: number }).readyState = this.CLOSING;
      }
    }
    const client = createGatewayClient({
      baseUrl: "http://gateway.test",
      apiKey: FAKE_API_KEY,
      fetch: plugin.fetch,
      websocketUrl: "ws://gateway.test:443",
      WebSocket: Lingering,
    });
    const controller = new AbortController();
    const iterator = client.events({ signal: controller.signal })[Symbol.asyncIterator]();
    const next = iterator.next();
    const socket = await opened(plugin);
    controller.abort();
    expect(await next).toEqual({ done: true, value: undefined });
    expect(socket.readyState).toBe(2);
  });

  it("throws a network error when the websocket closes before it opens", async () => {
    const plugin = createFakePlugin({ fixture: minimalFixture() });
    class Refused extends plugin.WebSocket {
      constructor(url: string | URL) {
        super(url);
        // Like a real socket, the failure is reported after the constructor returns.
        queueMicrotask(() =>
          (this as unknown as { drop(code: number, reason: string): void }).drop(1006, ""),
        );
      }
    }
    const client = createGatewayClient({
      baseUrl: "http://gateway.test",
      apiKey: FAKE_API_KEY,
      fetch: plugin.fetch,
      WebSocket: Refused,
    });
    await expect(client.events()[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      kind: "network",
      code: "websocket_failed",
    });
  });
});

describe("websocket URL", () => {
  async function urlOf(options: Parameters<typeof fakeGateway>[0]) {
    const { client, plugin } = fakeGateway(options);
    const iterator = client.events()[Symbol.asyncIterator]();
    const next = iterator.next();
    const socket = await opened(plugin);
    plugin.closeSockets();
    await next;
    return socket.url;
  }

  it("uses ws:// and websocketport when baseUrl is http", async () => {
    // The fixture's config has websocketport 443 and websocketport_wss 8443.
    expect(await urlOf({ client: { baseUrl: "http://192.0.2.1:80" } })).toBe("ws://192.0.2.1:443");
  });

  it("uses wss:// and websocketport_wss when baseUrl is https", async () => {
    expect(await urlOf({ client: { baseUrl: "https://gateway.example" } })).toBe(
      "wss://gateway.example:8443",
    );
  });

  it("prefers websocketUrl", async () => {
    expect(
      await urlOf({
        client: { baseUrl: "https://gateway.example", websocketUrl: "wss://proxy.example/ws" },
      }),
    ).toBe("wss://proxy.example/ws");
  });
});

describe("event schema", () => {
  it("is exported for consumers with their own socket", () => {
    expect(
      gatewayEventSchema.safeParse({
        t: "event",
        e: "added",
        r: "groups",
        id: "3",
        group: { name: "x" },
      }).success,
    ).toBe(true);
    expect(
      gatewayEventSchema.safeParse({ t: "event", e: "changed", r: "unknown", id: "1" }).success,
    ).toBe(false);
  });
});
