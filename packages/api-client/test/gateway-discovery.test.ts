import { describe, expect, it } from "vite-plus/test";
import { discoverPhoscon } from "../src/gateway/index.js";
import { recordingFetch } from "./support/store.ts";

// The format documented at https://dresden-elektronik.github.io/deconz-rest-doc/getting_started/
const documented = [
  {
    id: "00212EFFFF000001",
    internalipaddress: "192.0.2.10",
    macaddress: "00212EFFFF000001",
    internalport: "80",
    name: "Phoscon-GW",
  },
];

describe("discoverPhoscon", () => {
  it("reads the documented format: port as a string, no public address", async () => {
    const { requests, fetch } = recordingFetch(() => Response.json(documented));
    const gateways = await discoverPhoscon({ fetch });
    expect(requests[0]!.url).toBe("https://phoscon.de/discover");
    expect(gateways).toEqual([
      {
        bridgeId: "00212EFFFF000001",
        name: "Phoscon-GW",
        internalIpAddress: "192.0.2.10",
        internalPort: 80,
        url: "http://192.0.2.10:80",
      },
    ]);
  });

  it("also accepts a numeric port and a public address", async () => {
    const { fetch } = recordingFetch(() =>
      Response.json([{ ...documented[0], internalport: 8080, publicipaddress: "198.51.100.1" }]),
    );
    const [gateway] = await discoverPhoscon({ fetch });
    expect(gateway).toMatchObject({ internalPort: 8080, url: "http://192.0.2.10:8080" });
  });

  it("returns an empty list when the service knows no gateway", async () => {
    const { fetch } = recordingFetch(() => Response.json([]));
    await expect(discoverPhoscon({ fetch })).resolves.toEqual([]);
  });

  it("throws an http error on a 502 instead of returning an empty list", async () => {
    const { fetch } = recordingFetch(() => new Response("Bad Gateway", { status: 502 }));
    await expect(discoverPhoscon({ fetch })).rejects.toMatchObject({ kind: "http", status: 502 });
  });

  it("throws a parse error on a body it cannot read", async () => {
    const { fetch } = recordingFetch(() => Response.json({ unexpected: true }));
    await expect(discoverPhoscon({ fetch })).rejects.toMatchObject({
      kind: "parse",
      code: "invalid_body",
    });
  });
});
