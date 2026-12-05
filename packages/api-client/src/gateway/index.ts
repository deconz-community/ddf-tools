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
export {
  createGatewayClient,
  DEFAULT_ACCEPT,
  type GatewayClient,
  type GatewayClientOptions,
  type GatewayRequest,
} from "./client.js";
export { createApiKey, type CreateApiKeyOptions } from "./api-key.js";
export {
  findGateway,
  type FindGatewayOptions,
  type FindGatewayResult,
  type FoundGateway,
} from "./find.js";
export {
  discoverPhoscon,
  PHOSCON_DISCOVERY_URL,
  type DiscoverPhosconOptions,
  type PhosconGateway,
} from "./discovery.js";
export * as config from "./endpoints/config.js";
export * as light from "./endpoints/light.js";
export * as sensor from "./endpoints/sensor.js";
export * as group from "./endpoints/group.js";
export * as device from "./endpoints/device.js";
export * as ddf from "./endpoints/ddf.js";
export * as alarmSystem from "./endpoints/alarm-system.js";
export * as touchlink from "./endpoints/touchlink.js";
export * as userparameter from "./endpoints/userparameter.js";
export * as capabilities from "./endpoints/capabilities.js";
export * as info from "./endpoints/info.js";
export { uploadBundles, type GatewayBundleFile, type GatewayBundleUploadResult } from "./upload.js";
export * as scene from "./endpoints/scene.js";
export * as rule from "./endpoints/rule.js";
export * as schedule from "./endpoints/schedule.js";
export * as resourcelink from "./endpoints/resourcelink.js";
export {
  alarmSystemEventSchema,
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
  alarmSystemSchema,
  basicConfigSchema,
  capabilitiesSchema,
  configSchema,
  ddfDescriptorSchema,
  ddfDescriptorsSchema,
  ddfSchema,
  deviceSchema,
  groupSchema,
  lightSchema,
  resourcelinkSchema,
  ruleActionSchema,
  ruleConditionSchema,
  ruleSchema,
  scheduleCommandSchema,
  scheduleSchema,
  scheduleTimeSchema,
  sensorSchema,
  touchlinkScanSchema,
} from "./schemas.js";
