export { ApiError, type ApiErrorInit, type ApiErrorKind } from "../core/error.js";
export type {
  EndpointDefinition,
  EndpointMetadata,
  EndpointParams,
  EndpointUrlParams,
  EndpointResult,
  HttpMethod,
  KnownParam,
  ParamDefinition,
  ParamLocation,
  ParamMetadata,
  ResponseDefinition,
} from "../core/endpoint.js";
export { isEndpoint } from "../core/endpoint.js";
export type { RequestOptions, ResponseMismatch } from "../core/client.js";
export { createStoreClient, type StoreClient, type StoreClientOptions } from "./client.js";
export * as bundle from "./endpoints/bundle.js";
export * as health from "./endpoints/health.js";
export * as account from "./endpoints/account.js";
export * as auth from "./endpoints/auth.js";
export * as avatar from "./endpoints/avatar.js";
export * as token from "./endpoints/token.js";
export * as user from "./endpoints/user.js";
export * as uuid from "./endpoints/uuid.js";
export {
  STORE_UPLOAD_STATES,
  uploadBundles,
  type StoreBundleFile,
  type StoreBundleUploadFileResult,
  type StoreUploadErrorCode,
  type StoreUploadState,
} from "./upload.js";
export { STORE_ERROR_CODES, type StoreErrorCode } from "./errors.js";
