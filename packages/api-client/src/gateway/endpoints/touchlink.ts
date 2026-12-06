/**
 * Touchlink: finds lights close to the gateway, even in another network, to
 * identify or reset them. Checked against `deconz-rest-plugin` at `497fe78`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { touchlinkScanSchema } from "../schemas.js";

const category = "Touchlink";

const scanId = {
  in: "path",
  schema: z.string().min(1),
  description: "The id of a device in the last scan's results.",
  knownParam: "touchlink/id",
  sample: "1",
} as const;

// rest_touchlink.cpp · touchlinkScan
export const scan = defineEndpoint({
  method: "POST",
  path: "/touchlink/scan",
  category,
  destructive: false,
  description:
    "Start a touchlink scan; read its results with `getScan`. The gateway leaves its network while it scans.",
  params: {},
  response: { type: "empty" },
});

// rest_touchlink.cpp · getTouchlinkScanResults
export const getScan = defineEndpoint({
  method: "GET",
  path: "/touchlink/scan",
  category,
  destructive: false,
  description: "Get the state of the touchlink scan and the devices it found, keyed by id.",
  params: {},
  response: { type: "json", schema: touchlinkScanSchema },
});

// rest_touchlink.cpp · identifyLight
export const identify = defineEndpoint({
  method: "POST",
  path: "/touchlink/:id/identify",
  category,
  destructive: false,
  description: "Make a scanned device blink.",
  params: { id: scanId },
  response: { type: "empty" },
});

// rest_touchlink.cpp · resetLight
export const reset = defineEndpoint({
  method: "POST",
  path: "/touchlink/:id/reset",
  category,
  destructive: true,
  description: "Reset a scanned device to factory settings: it leaves its network.",
  params: { id: scanId },
  response: { type: "empty" },
});
