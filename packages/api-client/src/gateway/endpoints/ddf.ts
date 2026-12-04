/**
 * The DDF bundles the gateway holds: their descriptors, download and upload.
 * Checked against `deconz-rest-plugin` at `c12ae71`.
 */
import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import { ddfDescriptorsSchema } from "../schemas.js";

const category = "DDF";

const bundleHash = z.string().regex(/^[0-9a-fA-F]{64}$/);

// rest_ddf.cpp · REST_DDF_GetDescriptors
export const descriptors = defineEndpoint({
  method: "GET",
  path: "/ddf/descriptors",
  category,
  destructive: false,
  description:
    "List the descriptors of the bundles on the gateway, keyed by bundle hash, 64 per page; `next` is the next page.",
  params: {
    next: {
      in: "query",
      schema: z.number().int().min(1).optional(),
      description: "The page to read: the `next` of the previous page.",
    },
  },
  response: { type: "json", schema: ddfDescriptorsSchema },
});

// rest_ddf.cpp · REST_DDF_GetBundle
export const getBundle = defineEndpoint({
  method: "GET",
  path: "/ddf/bundles/:hash",
  category,
  destructive: false,
  description: "Download a bundle (`.ddb`) by its hash.",
  params: {
    hash: {
      in: "path",
      schema: bundleHash,
      description: "The bundle hash, as listed by `descriptors`.",
      knownParam: "bundle/hash",
      sample: "0".repeat(64),
    },
  },
  response: { type: "blob" },
});

// rest_ddf.cpp · REST_DDF_PostBundles
export const uploadBundle = defineEndpoint({
  method: "POST",
  path: "/ddf/bundles",
  category,
  destructive: false,
  description:
    "Upload one bundle (`.ddb`, 512 kB at most) and return its hash. An invalid bundle throws an `ApiError` coded `invalid_ddf_bundle`; use `uploadBundles` for several files.",
  params: {
    data: {
      in: "form",
      schema: z.union([
        z.instanceof(Blob),
        z.object({ name: z.string().min(1), content: z.instanceof(Blob) }),
      ]),
      description: "The `.ddb` file.",
    },
  },
  response: { type: "json", schema: z.object({ id: z.string() }) },
});
