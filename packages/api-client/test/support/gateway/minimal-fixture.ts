import type { GatewayFixture } from "./fixture.ts";

export const MINIMAL_BRIDGE_ID = "00212EFFFF000001";

/**
 * A small hand-written fixture, until the recorded one lands (#179). It is
 * already anonymized, in the shape `record-fixtures` writes, and returns a
 * fresh copy on each call.
 */
export function minimalFixture(): GatewayFixture {
  return structuredClone({
    meta: {
      firmware: "0x26780700",
      plugin: "2.28.1",
      pluginCommit: "c12ae714",
      apiversion: "1.16.0",
      accept: "application/vnd.ddel.v1.1",
      recordedAt: "2026-01-01T00:00:00.000Z",
      eventsDuration: 0,
      unavailable: { "/alarmsystems": 404 },
    },
    basicConfig: {
      name: "Phoscon-GW",
      modelid: "deCONZ",
      swversion: "2.28.1",
      apiversion: "1.16.0",
      datastoreversion: "93",
      mac: "b8:27:eb:00:00:01",
      bridgeid: MINIMAL_BRIDGE_ID,
      factorynew: false,
      replacesbridgeid: null,
      starterkitid: "",
    },
    resources: {
      "/config": {
        name: "Phoscon-GW",
        bridgeid: MINIMAL_BRIDGE_ID,
        mac: "b8:27:eb:00:00:01",
        ipaddress: "192.0.2.1",
        netmask: "255.255.255.0",
        gateway: "192.0.2.2",
        swversion: "2.28.1",
        apiversion: "1.16.0",
        fwversion: "0x26780700",
        websocketport: 443,
        websocketport_wss: 8443,
        websocketnotifyall: true,
        whitelist: {
          "0000000001": {
            "create date": "2026-01-01T00:00:00",
            "last use date": "2026-01-01T00:00:00",
            name: "user-1",
          },
        },
        // Fields the plugin only sends from `Accept: application/vnd.ddel.v1`.
        permitjoin: 0,
        permitjoinfull: 0,
        otauactive: false,
        otaustate: "off",
        groupdelay: 50,
        discovery: true,
        updatechannel: "stable",
        fwneedupdate: false,
        runmode: "normal",
      },
      "/lights": {
        "1": {
          name: "Configuration tool 1",
          type: "Configuration tool",
          modelid: "ConBee II",
          manufacturername: "dresden elektronik",
          uniqueid: "00:21:2e:ff:ff:00:00:01-01",
          etag: "11111111111111111111111111111111",
          hascolor: false,
          state: { reachable: true },
        },
        "2": {
          name: "Ceiling",
          type: "Extended color light",
          modelid: "LCT015",
          manufacturername: "Philips",
          uniqueid: "00:17:88:00:00:00:00:02-0b",
          etag: "22222222222222222222222222222222",
          hascolor: true,
          ctmax: 500,
          ctmin: 153,
          colorcapabilities: ["ct", "hs", "xy"],
          state: { on: false, bri: 1, ct: 366, reachable: true },
        },
      },
      "/sensors": {
        "1": {
          name: "Daylight",
          type: "Daylight",
          modelid: "PHDL00",
          manufacturername: "Philips",
          uniqueid: "00:21:2e:ff:ff:00:00:01-01-fff0",
          config: { on: true, configured: true, sunriseoffset: 30, sunsetoffset: -30 },
          state: { daylight: true, status: 170 },
        },
        "2": {
          name: "Motion",
          type: "ZHAPresence",
          modelid: "lumi.sensor_motion.aq2",
          manufacturername: "LUMI",
          uniqueid: "00:15:8d:00:00:00:00:03-01-0406",
          config: { on: true, reachable: true, battery: 90 },
          state: { presence: false },
        },
      },
      "/groups": {
        "1": {
          name: "Living room",
          type: "LightGroup",
          etag: "33333333333333333333333333333333",
          lights: ["2"],
          action: { on: false, bri: 1 },
          state: { all_on: false, any_on: false },
          scenes: [{ id: "1", name: "Evening" }],
          devicemembership: [],
          hidden: false,
          multideviceids: [],
          lightsequence: [],
        },
      },
      "/groups/1/scenes": {
        "1": { name: "Evening", lights: ["2"] },
      },
      "/devices": ["00:21:2e:ff:ff:00:00:01", "00:17:88:00:00:00:00:02", "00:15:8d:00:00:00:00:03"],
      "/devices/00:17:88:00:00:00:00:02": {
        uniqueid: "00:17:88:00:00:00:00:02",
        manufacturername: "Philips",
        modelid: "LCT015",
        name: "Ceiling",
        subdevices: [{ uniqueid: "00:17:88:00:00:00:00:02-0b", type: "Extended color light" }],
      },
      "/rules": {},
      "/schedules": {},
      "/resourcelinks": {},
    },
    events: [
      {
        at: 0,
        message: {
          t: "event",
          e: "changed",
          r: "sensors",
          id: "2",
          uniqueid: "00:15:8d:00:00:00:00:03-01-0406",
          state: { presence: true },
        },
      },
    ],
  } satisfies GatewayFixture);
}
