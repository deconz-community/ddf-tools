import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vite-plus/test";
import { discoverSsdp, type SsdpSocket } from "../src/gateway/node/index.js";

/** A deCONZ answer to `M-SEARCH`, as `upnp.cpp` writes it. */
function deconzReply(ip: string, port: number, bridgeId: string) {
  return [
    "HTTP/1.1 200 OK",
    "CACHE-CONTROL: max-age=100",
    "EXT:",
    `LOCATION: http://${ip}:${port}/description.xml`,
    "SERVER: Linux/3.14.0 UPnP/1.0 IpBridge/1.26.0",
    `GWID.phoscon.de: ${bridgeId}`,
    `hue-bridgeid: ${bridgeId}`,
    "ST: urn:schemas-upnp-org:device:basic:1",
    "USN: uuid:00000000-0000-4000-8000-000000000001::urn:schemas-upnp-org:device:basic:1",
    "",
    "",
  ].join("\r\n");
}

/** A Hue bridge answers too, without `GWID.phoscon.de`. */
const hueReply = [
  "HTTP/1.1 200 OK",
  "LOCATION: http://192.0.2.50:80/description.xml",
  "hue-bridgeid: 001788FFFE000001",
  "",
  "",
].join("\r\n");

class FakeSocket extends EventEmitter implements SsdpSocket {
  sent: Array<{ message: string; port: number; address: string }> = [];
  closed = false;
  constructor(private readonly replies: string[]) {
    super();
  }
  bind(callback?: () => void) {
    queueMicrotask(() => callback?.());
    return this;
  }
  send(
    message: Uint8Array | string,
    port: number,
    address: string,
    callback?: (error: Error | null) => void,
  ) {
    this.sent.push({ message: String(Buffer.from(message)), port, address });
    callback?.(null);
    for (const reply of this.replies) {
      setTimeout(
        () => this.emit("message", Buffer.from(reply), { address: "192.0.2.1", port: 1900 }),
        1,
      );
    }
  }
  close() {
    this.closed = true;
  }
}

describe("discoverSsdp", () => {
  it("sends M-SEARCH to 239.255.255.250:1900 and reads LOCATION and GWID.phoscon.de", async () => {
    const socket = new FakeSocket([deconzReply("192.0.2.10", 80, "00212EFFFF000001")]);
    const gateways = await discoverSsdp({ duration: 20, createSocket: () => socket });

    expect(socket.sent).toHaveLength(1);
    expect(socket.sent[0]).toMatchObject({ port: 1900, address: "239.255.255.250" });
    expect(socket.sent[0]!.message).toMatch(/^M-SEARCH \* HTTP\/1\.1\r\n/);
    expect(socket.sent[0]!.message).toContain('MAN: "ssdp:discover"');
    expect(gateways).toEqual([
      {
        bridgeId: "00212EFFFF000001",
        url: "http://192.0.2.10",
        location: "http://192.0.2.10:80/description.xml",
      },
    ]);
    expect(socket.closed).toBe(true);
  });

  it("keeps one result per bridge ID and ignores devices that are not deCONZ gateways", async () => {
    const socket = new FakeSocket([
      deconzReply("192.0.2.10", 80, "00212EFFFF000001"),
      deconzReply("192.0.2.10", 80, "00212EFFFF000001"),
      deconzReply("192.0.2.11", 8080, "00212EFFFF000002"),
      hueReply,
      "not an http message",
    ]);
    const gateways = await discoverSsdp({ duration: 20, createSocket: () => socket });
    expect(gateways.map((gateway) => gateway.bridgeId)).toEqual([
      "00212EFFFF000001",
      "00212EFFFF000002",
    ]);
  });

  it("listens for the given duration", async () => {
    vi.useFakeTimers();
    try {
      const socket = new FakeSocket([]);
      let done = false;
      const search = discoverSsdp({ duration: 3000, createSocket: () => socket }).then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(2900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      await search;
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops early on abort and returns what it found", async () => {
    const socket = new FakeSocket([deconzReply("192.0.2.10", 80, "00212EFFFF000001")]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const gateways = await discoverSsdp({
      duration: 60_000,
      createSocket: () => socket,
      signal: controller.signal,
    });
    expect(gateways).toHaveLength(1);
    expect(socket.closed).toBe(true);
  });

  it("throws a network error when the socket fails", async () => {
    const socket = new FakeSocket([]);
    socket.bind = (callback?: () => void) => {
      queueMicrotask(() => socket.emit("error", new Error("EADDRINUSE")));
      void callback;
      return socket;
    };
    await expect(discoverSsdp({ duration: 50, createSocket: () => socket })).rejects.toMatchObject({
      kind: "network",
      code: "ssdp_failed",
    });
  });
});
