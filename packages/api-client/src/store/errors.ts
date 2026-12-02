/**
 * Every `code` a DDF store sends in `{ error: { code, message, details? } }`,
 * found on `ApiError.code` when `kind` is `store`. Upload results reuse some of
 * them per file (`StoreUploadErrorCode`).
 */
export const STORE_ERROR_CODES = [
  // Requests and authentication
  "validation_error",
  "invalid_request",
  "not_found",
  "internal_error",
  "rate_limited",
  "origin_not_allowed",
  "csrf_rejected",
  "unauthenticated",
  "invalid_api_token",
  "token_revoked",
  "token_not_found",
  // Accounts
  "email_exists",
  "username_exists",
  "invalid_credentials",
  "email_not_verified",
  "invalid_token",
  "email_delivery_failed",
  "profile_conflict",
  "user_not_found",
  // Avatars
  "avatars_unavailable",
  "avatar_not_found",
  "avatar_too_large",
  "invalid_user",
  "invalid_image",
  "invalid_image_size",
  // Bundles
  "bundle_not_found",
  "bundle_forbidden",
  "contributor_required",
  "invalid_deprecation_message",
  "system_signing_unavailable",
  "system_key_invalid",
  "signing_failed",
  // Uploads, per file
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
] as const;

export type StoreErrorCode = (typeof STORE_ERROR_CODES)[number];
