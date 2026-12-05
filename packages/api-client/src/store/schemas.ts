import { z } from "zod";

export const bundleSignatureSchema = z.object({
  key: z.string(),
  type: z.enum(["system", "user"]),
});

export const bundleSummarySchema = z.object({
  id: z.string(),
  ddf_uuid: z.string(),
  vendor: z.string(),
  product: z.string(),
  version_deconz: z.string(),
  info: z.string().nullable(),
  user_created: z.string().nullable(),
  source_last_modified: z.string(),
  content_hash: z.string(),
  deprecation_message: z.string().nullable(),
  device_identifiers: z.array(z.object({ manufacturer: z.string(), model: z.string() })),
  signatures: z.array(bundleSignatureSchema),
});

export const bundleDetailSchema = bundleSummarySchema.extend({
  content_size: z.number(),
  file_count: z.number(),
});

export const uploadStateSchema = z.enum(["alpha", "beta", "stable"]);

export const bundleUploadErrorCodeSchema = z.enum([
  "validation_error",
  "contributor_required",
  "system_signing_unavailable",
  "system_key_invalid",
  "uploader_keypair_missing",
  "uploader_keypair_invalid",
  "uploader_keypair_mismatch",
  "invalid_bundle",
  "invalid_desc",
  "missing_uuid",
  "missing_version_deconz",
  "invalid_signature",
  "duplicate_signature",
  "uuid_forbidden",
  "bundle_hash_already_exists",
]);

export const bundleUploadFileResultSchema = z.discriminatedUnion("success", [
  z.object({ file: z.string(), success: z.literal(true), id: z.string() }),
  z.object({
    file: z.string(),
    success: z.literal(false),
    error: z.object({ code: bundleUploadErrorCodeSchema, message: z.string() }),
  }),
]);

export const accountSchema = z.object({
  id: z.string(),
  email: z.string(),
  username: z.string(),
  public_key: z.string().nullable(),
  private_key: z.string().nullable(),
  is_contributor: z.boolean(),
  email_verified: z.boolean(),
  date_created: z.string(),
  last_login: z.string().nullable(),
});

export const publicUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  public_key: z.string().nullable(),
  is_contributor: z.boolean(),
  date_created: z.string(),
});

export const storeTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  date_created: z.string(),
  last_used: z.string().nullable(),
  revoked: z.boolean(),
});
