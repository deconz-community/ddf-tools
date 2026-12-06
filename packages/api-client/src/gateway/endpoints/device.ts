/**
 * Devices, the physical nodes behind lights and sensors, with their DDF. The
 * plugin calls this API « unstable ».
 * Checked against `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { deviceUniqueId, optional, required } from "./params.js";
import { ddfSchema, deviceSchema } from "../schemas.js";

const category = "Devices";

// rest_devices.cpp · getAllDevices
export const list = defineEndpoint({
  method: "GET",
  path: "/devices",
  category,
  destructive: false,
  description: "List the uniqueid of every device.",
  params: {},
  response: { type: "json", schema: z.array(z.string()) },
});

// rest_devices.cpp · getDevice
export const get = defineEndpoint({
  method: "GET",
  path: "/devices/:uniqueid",
  category,
  destructive: false,
  description: "Get a device, its DDF policy and its subdevices with their items.",
  params: { uniqueid: deviceUniqueId },
  response: { type: "json", schema: deviceSchema },
});

// rest_devices.cpp · putDeviceReloadDDF
export const reloadDdf = defineEndpoint({
  method: "PUT",
  path: "/devices/:uniqueid/ddf/reload",
  category,
  destructive: false,
  description: "Reload the DDF files and bundles of a device.",
  params: { uniqueid: deviceUniqueId },
  response: { type: "json", schema: z.object({ reload: z.string() }) },
});

const ddfPolicySchema = z.enum(["latest_prefer_stable", "latest", "pin", "raw_json"]);

// rest_devices.cpp · putDeviceSetDDFPolicy
export const setDdfPolicy = defineEndpoint({
  method: "PUT",
  path: "/devices/:uniqueid/ddf/policy",
  category,
  destructive: false,
  description:
    "Choose which DDF a device runs on: the latest bundle (stable first, or any), a pinned bundle, or the raw JSON files.",
  params: {
    uniqueid: deviceUniqueId,
    policy: required(ddfPolicySchema, "The DDF policy.", "latest_prefer_stable"),
    hash: optional(
      z.string().regex(/^[0-9a-fA-F]{64}$/),
      "The bundle hash to run on; required by the `pin` policy.",
    ),
  },
  refine: {
    check: (params) => params.policy !== "pin" || params.hash !== undefined,
    message: "the `pin` policy needs a `hash`.",
  },
  response: {
    type: "json",
    schema: z.object({ policy: ddfPolicySchema, hash: z.string().optional() }),
  },
});

// rest_devices.cpp · getDeviceDDF
export const getDdf = defineEndpoint({
  method: "GET",
  path: "/devices/:uniqueid/ddf",
  category,
  destructive: false,
  description: "Get the DDF a device runs on, without the items' default values.",
  params: { uniqueid: deviceUniqueId },
  response: { type: "json", schema: ddfSchema },
});

// rest_devices.cpp · getDeviceDDF
export const getDdfFull = defineEndpoint({
  method: "GET",
  path: "/devices/:uniqueid/ddffull",
  category,
  destructive: false,
  description: "Get the DDF a device runs on, with every attribute of its items.",
  params: { uniqueid: deviceUniqueId },
  response: { type: "json", schema: ddfSchema },
});

// rest_devices.cpp · RIS_GetDeviceIntrospect
export const introspect = defineEndpoint({
  method: "GET",
  path: "/devices/:uniqueid/introspect",
  category,
  destructive: false,
  description: "Get the introspection of a device (not implemented by the plugin yet).",
  params: { uniqueid: deviceUniqueId },
  response: { type: "json", schema: z.looseObject({ introspect: z.boolean().optional() }) },
});

// rest_devices.cpp · RIS_GetDeviceItemIntrospect
export const introspectItem = defineEndpoint({
  method: "GET",
  path: "/devices/:uniqueid/:item/introspect",
  category,
  destructive: false,
  description:
    "Describe one item of a sensor: its type, range and, for `state/buttonevent`, its buttons and values.",
  params: {
    uniqueid: {
      in: "path",
      schema: z.string().min(1),
      description:
        "The sensor's uniqueid (`00:11:22:33:44:55:66:77-01-0406`). The plugin does not find lights here.",
      knownParam: "sensor/uniqueid",
      sample: "00:11:22:33:44:55:66:77-01-0406",
    },
    item: {
      in: "path",
      schema: z.string().regex(/^[a-z]+(\/[a-z0-9_]+)+$/),
      description: "The item, with its prefix (`state/buttonevent`, `config/on`).",
      multiSegment: true,
      sample: "state/buttonevent",
    },
  },
  response: {
    type: "json",
    schema: z.looseObject({
      type: z.string(),
      minval: z.number().optional(),
      maxval: z.number().optional(),
      buttons: z.record(z.string(), z.looseObject({ name: z.string() })).optional(),
      values: z
        .record(z.string(), z.looseObject({ button: z.number(), action: z.string() }))
        .optional(),
    }),
  },
});

// rest_devices.cpp · putDeviceInstallCode
export const setInstallCode = defineEndpoint({
  method: "PUT",
  path: "/devices/:uniqueid/installcode",
  category,
  destructive: false,
  description: "Register the Zigbee 3.0 install code of a device, so that it can join securely.",
  params: {
    uniqueid: deviceUniqueId,
    installcode: {
      ...required(
        z.string().regex(/^[0-9a-fA-F]+$/),
        "The install code printed on the device, in hexadecimal.",
      ),
      secret: true,
    },
  },
  response: { type: "json", schema: z.object({ installcode: z.string(), mmohash: z.string() }) },
});
