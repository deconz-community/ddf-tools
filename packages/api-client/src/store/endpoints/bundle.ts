import { z } from "zod";
import { defineEndpoint } from "../../core/endpoint.js";
import {
  bundleDetailSchema,
  bundleSignatureSchema,
  bundleSummarySchema,
  bundleUploadFileResultSchema,
  uploadStateSchema,
} from "../schemas.js";

const category = "Bundles";

const bundleId = {
  in: "path",
  schema: z.string().min(1),
  description: "The bundle's id on the store.",
  knownParam: "bundle/id",
  resource: "bundle",
  sample: "0c5d1c3a-6a7e-4d0c-9a4a-3a4c3f1f9f0e",
} as const;

const optionalFilter = (description: string, sample: string) =>
  ({ in: "query", schema: z.string().max(200).optional(), description, sample }) as const;

export const search = defineEndpoint({
  method: "GET",
  path: "/v1/bundles",
  category,
  destructive: false,
  display: { columns: ["id", "vendor", "product", "version_deconz", "source_last_modified"] },
  description:
    "Search the latest bundle of each DDF. Text filters match a case-insensitive substring.",
  params: {
    page: {
      in: "query",
      schema: z.number().int().min(1).optional(),
      description: "The page to return, from 1.",
      sample: 1,
    },
    limit: {
      in: "query",
      schema: z.number().int().min(1).optional(),
      description: "Bundles per page; the store caps it at 20.",
      sample: 20,
    },
    vendor: optionalFilter("Filter on the vendor.", "IKEA"),
    product: optionalFilter("Filter on the product name.", "STARKVIND"),
    manufacturer: optionalFilter(
      "Filter on a device's Zigbee manufacturer name.",
      "IKEA of Sweden",
    ),
    model: optionalFilter(
      "Filter on a device's Zigbee model identifier.",
      "STARKVIND Air purifier",
    ),
    has_key: {
      in: "query",
      schema: z.string().max(200).optional(),
      description: "Only bundles signed with this public key.",
      knownParam: "user/public-key",
    },
    show_deprecated: {
      in: "query",
      schema: z.boolean().optional(),
      description: "Include deprecated bundles.",
      sample: false,
    },
  },
  response: {
    type: "json",
    schema: z.object({
      items: z.array(bundleSummarySchema),
      total_count: z.number(),
      page: z.number(),
      limit: z.number(),
    }),
  },
});

export const get = defineEndpoint({
  method: "GET",
  path: "/v1/bundles/:id",
  category,
  destructive: false,
  description: "Get a bundle's details.",
  params: { id: bundleId },
  response: { type: "json", schema: bundleDetailSchema },
});

export const versions = defineEndpoint({
  method: "GET",
  path: "/v1/bundles/:id/versions",
  category,
  destructive: false,
  display: { columns: ["id", "vendor", "product", "version_deconz", "source_last_modified"] },
  description: "List every version of a bundle's DDF, newest first.",
  params: { id: bundleId },
  response: {
    type: "json",
    schema: z.object({ items: z.array(bundleSummarySchema), total_count: z.number() }),
  },
});

export const download = defineEndpoint({
  method: "GET",
  path: "/v1/bundles/:id/download",
  category,
  destructive: false,
  description: "Download a bundle's `.ddb` file.",
  params: { id: bundleId },
  response: { type: "blob" },
});

export const upload = defineEndpoint({
  method: "POST",
  path: "/v1/bundles",
  category,
  destructive: false,
  description:
    "Upload up to 100 bundles in one request. Each file gets its own result; use `uploadBundles` for larger batches.",
  params: {
    state: {
      in: "query",
      schema: uploadStateSchema,
      description: "The bundle state to publish at. `beta` and `stable` require a contributor.",
      sample: "alpha",
    },
    files: {
      in: "form",
      schema: z
        .array(z.object({ name: z.string().min(1), content: z.instanceof(Blob) }))
        .min(1)
        .max(100),
      description: "The `.ddb` files to upload.",
    },
  },
  response: {
    type: "json",
    schema: z.object({ results: z.array(bundleUploadFileResultSchema) }),
  },
});

const lifecycleSignatures = z.array(bundleSignatureSchema);

export const sign = defineEndpoint({
  method: "POST",
  path: "/v1/bundles/:id/signatures",
  category,
  destructive: false,
  description:
    "Set a bundle's state by adding the store's signature. `beta` and `stable` require a contributor.",
  params: {
    id: bundleId,
    state: {
      in: "body",
      schema: uploadStateSchema,
      description: "The bundle state to set.",
      sample: "beta",
    },
  },
  response: {
    type: "json",
    schema: z.object({
      success: z.literal(true),
      state: uploadStateSchema,
      signatures: lifecycleSignatures,
    }),
  },
});

export const deprecate = defineEndpoint({
  method: "POST",
  path: "/v1/bundles/:id/deprecate",
  category,
  destructive: true,
  description:
    "Deprecate a bundle with a message of at least 10 characters, or clear its deprecation with `null`.",
  params: {
    id: bundleId,
    message: {
      in: "body",
      schema: z.string().min(10).nullable(),
      description: "Why the bundle is deprecated, or `null` to clear it.",
      sample: "Replaced by a newer DDF.",
    },
  },
  response: {
    type: "json",
    schema: z.object({
      success: z.literal(true),
      deprecation_message: z.string().nullable(),
      signatures: lifecycleSignatures,
    }),
  },
});
