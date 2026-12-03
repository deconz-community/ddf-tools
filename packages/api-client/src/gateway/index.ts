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
export type { RequestOptions, ResponseMismatch } from "../core/client.js";
export {
  createGatewayClient,
  DEFAULT_ACCEPT,
  type GatewayClient,
  type GatewayClientOptions,
  type GatewayRequest,
} from "./client.js";
export * as config from "./endpoints/config.js";
export * as light from "./endpoints/light.js";
export * as sensor from "./endpoints/sensor.js";
export * as group from "./endpoints/group.js";
export {
  gatewayEventSchema,
  groupEventSchema,
  lightEventSchema,
  sceneCalledEventSchema,
  sensorEventSchema,
  type EventsOptions,
  type GatewayEvent,
  type GatewayEventMessage,
} from "./events.js";
export {
  DECONZ_ERROR_CODES,
  type DeconzErrorCode,
  type DeconzErrorDetails,
  type DeconzErrorItem,
} from "./errors.js";
export {
  basicConfigSchema,
  configSchema,
  groupSchema,
  lightSchema,
  sensorSchema,
} from "./schemas.js";
