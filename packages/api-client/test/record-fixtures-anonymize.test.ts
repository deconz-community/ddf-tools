import { describe, expect, it } from "vite-plus/test";
import { anonymizeFixture } from "../scripts/record-fixtures/anonymize.ts";
import type { GatewayFixture } from "./support/gateway/fixture.ts";

// Values a real gateway could send. None of them may survive anonymization.
const REAL = {
  bridgeid: "00212EFFFF07D2A1",
  coordinator: "00:21:2e:ff:ff:07:d2:a1",
  mac: "dc:a6:32:1b:2c:3d",
  ip: "192.168.1.42",
  routerIp: "192.168.1.1",
  wifiIp: "192.168.1.43",
  apiKey: "A1B2C3D4E5",
  otherKey: "F6E5D4C3B2A1F6E5D4C3B2A1F6E5D4C3",
  userName: "Jane's iPhone",
  otherUserName: "Phoscon#B1920x1080",
  bulb: "00:17:88:01:08:a2:b3:c4",
  motion: "00:15:8d:00:04:5e:6f:70",
  lat: "48.8566N",
  long: "2.3522E",
  wifiName: "Jane-Home-5G",
  uuid: "1c4b2f6e-9a3d-4e8b-b1c2-7d6e5f4a3b2c",
  gatewayName: "Maison Dupont",
} as const;

function realFixture(): GatewayFixture {
  return {
    meta: {
      firmware: "0x26780700",
      plugin: "2.28.1",
      pluginCommit: "c12ae714",
      apiversion: "1.16.0",
      accept: "application/vnd.ddel.v1.1",
      recordedAt: "2026-12-01T10:00:00.000Z",
      eventsDuration: 180,
      unavailable: {},
    },
    basicConfig: {
      name: REAL.gatewayName,
      swversion: "2.28.1",
      mac: REAL.mac,
      bridgeid: REAL.bridgeid,
    },
    resources: {
      "/config": {
        bridgeid: REAL.bridgeid,
        mac: REAL.mac,
        ipaddress: REAL.ip,
        gateway: REAL.routerIp,
        netmask: "255.255.255.0",
        wifiip: REAL.wifiIp,
        wifiname: REAL.wifiName,
        uuid: REAL.uuid,
        name: REAL.gatewayName,
        panid: 4242,
        swversion: "2.28.1",
        announceurl: "https://phoscon.de/discover",
        whitelist: {
          [REAL.apiKey]: { name: REAL.userName, "last use date": "2026-12-01T10:00:00" },
          [REAL.otherKey]: { name: REAL.otherUserName, "last use date": "2026-11-30T10:00:00" },
        },
      },
      "/lights": {
        "1": {
          name: "Configuration tool 1",
          uniqueid: `${REAL.coordinator}-01`,
          swversion: "0x26780700",
        },
        "2": { name: "Ceiling", uniqueid: `${REAL.bulb}-0b`, swversion: "1.2.3.4" },
      },
      "/sensors": {
        "1": {
          name: "Daylight",
          uniqueid: `${REAL.coordinator}-01-fff0`,
          config: { lat: REAL.lat, long: REAL.long, on: true },
        },
        "2": { name: "Motion", uniqueid: `${REAL.motion}-01-0406` },
      },
      "/devices": [REAL.coordinator, REAL.bulb.toUpperCase(), REAL.motion],
      [`/devices/${REAL.bulb}`]: {
        uniqueid: REAL.bulb,
        subdevices: [{ uniqueid: `${REAL.bulb}-0b` }],
      },
      "/info/notes": {
        text: `Gateway at http://${REAL.ip}:80, bridge ${REAL.bridgeid.toLowerCase()}`,
      },
    },
    events: [
      {
        at: 1200,
        message: { t: "event", e: "changed", r: "lights", id: "2", uniqueid: `${REAL.bulb}-0b` },
      },
      { at: 1500, message: `raw ${REAL.motion}` },
    ],
  };
}

const secrets = { apiKeys: [REAL.apiKey], hosts: [REAL.ip] };
const serialized = (fixture: GatewayFixture) => JSON.stringify(fixture);

describe("record-fixtures: anonymization", () => {
  it("replaces every bridge ID, MAC, IP, API key, user name, uniqueid and UUID", () => {
    const output = serialized(anonymizeFixture(realFixture(), secrets)).toLowerCase();
    const forms = (value: string) => [value, value.replaceAll(":", "")].map((v) => v.toLowerCase());
    for (const [name, value] of Object.entries(REAL)) {
      for (const form of forms(value)) expect(output, `${name}: ${form}`).not.toContain(form);
    }
  });

  it("gives the same output for the same input, run after run", () => {
    const first = anonymizeFixture(realFixture(), secrets);
    const second = anonymizeFixture(realFixture(), secrets);
    expect(second).toEqual(first);
  });

  it("does not modify its input", () => {
    const input = realFixture();
    anonymizeFixture(input, secrets);
    expect(input).toEqual(realFixture());
  });

  it("keeps cross-references consistent: uniqueids, devices, paths, events and the bridge ID", () => {
    const { basicConfig, resources, events } = anonymizeFixture(realFixture(), secrets);
    const lights = resources["/lights"] as Record<string, { uniqueid: string }>;
    const sensors = resources["/sensors"] as Record<string, { uniqueid: string }>;
    const devices = resources["/devices"] as string[];

    const bulb = lights["2"]!.uniqueid.replace(/-0b$/, "");
    const coordinator = lights["1"]!.uniqueid.replace(/-01$/, "");
    const motion = sensors["2"]!.uniqueid.replace(/-01-0406$/, "");

    // A uniqueid keeps its endpoint and cluster; nothing of the address, not even the manufacturer prefix (OUI).
    expect(bulb).toMatch(/^00:00:00:00(:[0-9a-f]{2}){4}$/);
    expect(serialized({ basicConfig, resources, events, meta: realFixture().meta })).not.toMatch(
      /00:17:88|00:21:2e|00:15:8d|dc:a6:32|00212e/i,
    );
    expect(new Set([bulb, coordinator, motion]).size).toBe(3);
    expect(sensors["1"]!.uniqueid).toBe(`${coordinator}-01-fff0`);
    expect(devices).toEqual([coordinator, bulb, motion]);
    expect(resources).toHaveProperty(`/devices/${bulb}`);
    expect(resources[`/devices/${bulb}`]).toEqual({
      uniqueid: bulb,
      subdevices: [{ uniqueid: `${bulb}-0b` }],
    });
    expect(events[0]?.message).toMatchObject({ uniqueid: `${bulb}-0b` });
    expect(events[1]?.message).toBe(`raw ${motion}`);

    // The bridge ID is the coordinator's IEEE address, upper-case and without separators.
    const bridgeid = coordinator.replaceAll(":", "").toUpperCase();
    expect(basicConfig.bridgeid).toBe(bridgeid);
    expect((resources["/config"] as { bridgeid: string }).bridgeid).toBe(bridgeid);
    expect((resources["/info/notes"] as { text: string }).text).toContain(bridgeid.toLowerCase());
  });

  it("replaces the gateway name and the PAN ID", () => {
    const { basicConfig, resources } = anonymizeFixture(realFixture(), secrets);
    const config = resources["/config"] as Record<string, unknown>;
    expect(basicConfig.name).toBe("Phoscon-GW");
    expect(config.name).toBe("Phoscon-GW");
    expect(config.panid).toBe(1);
  });

  it("maps the gateway MAC, IPs and API keys to stable placeholders", () => {
    const { basicConfig, resources } = anonymizeFixture(realFixture(), secrets);
    const config = resources["/config"] as Record<string, string> & {
      whitelist: Record<string, { name: string }>;
    };
    expect(config.mac).toBe(basicConfig.mac);
    // A locally administered address: nothing of the real one, not even its prefix.
    expect(config.mac).toMatch(/^02:00:00(:[0-9a-f]{2}){3}$/);
    // Documentation addresses (RFC 5737), the same one wherever the IP appears.
    expect(config.ipaddress).toMatch(/^192\.0\.2\.\d+$/);
    expect(config.gateway).toMatch(/^192\.0\.2\.\d+$/);
    expect(new Set([config.ipaddress, config.gateway, config.wifiip]).size).toBe(3);
    expect((resources["/info/notes"] as { text: string }).text).toContain(
      `http://${config.ipaddress}:80`,
    );

    // Keys keep their length; user names become placeholders.
    const keys = Object.keys(config.whitelist);
    expect(keys.map((key) => key.length)).toEqual([REAL.apiKey.length, REAL.otherKey.length]);
    expect(Object.values(config.whitelist).map((entry) => entry.name)).toEqual([
      "user-1",
      "user-2",
    ]);
  });

  it("leaves versions, the netmask, URLs and resource names alone", () => {
    const { resources } = anonymizeFixture(realFixture(), secrets);
    const config = resources["/config"] as Record<string, unknown>;
    expect(config).toMatchObject({
      netmask: "255.255.255.0",
      swversion: "2.28.1",
      announceurl: "https://phoscon.de/discover",
    });
    const lights = resources["/lights"] as Record<string, { name: string; swversion: string }>;
    expect(lights["2"]).toMatchObject({ name: "Ceiling", swversion: "1.2.3.4" });
  });

  it("blanks the location of the daylight sensor and the Wi-Fi name", () => {
    const { resources } = anonymizeFixture(realFixture(), secrets);
    const daylight = (resources["/sensors"] as Record<string, { config: Record<string, unknown> }>)[
      "1"
    ]!;
    expect(daylight.config).toEqual({ lat: "0.0000N", long: "0.0000E", on: true });
    expect((resources["/config"] as Record<string, unknown>).wifiname).toBe("wifi-1");
  });
});

describe("record-fixtures: anonymization of events and metadata", () => {
  it("anonymizes an IP that only appears in an event", () => {
    const input = realFixture();
    input.events.push({ at: 2000, message: { r: "sensors", config: { ipaddress: "10.1.2.3" } } });
    const output = anonymizeFixture(input, secrets);
    expect(JSON.stringify(output.events)).not.toContain("10.1.2.3");
    expect(output.events.at(-1)?.message).toMatchObject({
      config: { ipaddress: expect.stringMatching(/^192\.0\.2\.\d+$/) },
    });
  });

  it("anonymizes the paths listed as unavailable, with the same mapping", () => {
    const input = realFixture();
    input.meta.unavailable = { [`/devices/${REAL.motion}`]: 404, "/alarmsystems": 404 };
    const output = anonymizeFixture(input, secrets);
    const motion = (output.resources["/sensors"] as Record<string, { uniqueid: string }>)[
      "2"
    ]!.uniqueid.replace(/-01-0406$/, "");
    expect(output.meta.unavailable).toEqual({ [`/devices/${motion}`]: 404, "/alarmsystems": 404 });
  });
});
