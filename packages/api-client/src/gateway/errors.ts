import { ApiError } from "../core/error.js";

/**
 * The error types of `rest_api.h` (`ERR_*`), by number. `ApiError.code` holds
 * the name, in snake case and without the `ERR_` prefix, when `kind` is `deconz`.
 */
export const DECONZ_ERROR_CODES = {
  1: "unauthorized_user",
  2: "invalid_json",
  3: "resource_not_available",
  4: "method_not_available",
  5: "missing_parameter",
  6: "parameter_not_available",
  7: "invalid_value",
  8: "parameter_not_modifiable",
  11: "too_many_items",
  12: "invalid_ddf_bundle",
  100: "duplicate_exist",
  101: "link_button_not_pressed",
  201: "device_off",
  202: "device_not_reachable",
  301: "bridge_group_table_full",
  302: "device_group_table_full",
  402: "device_scenes_table_full",
  501: "not_allowed_sensor_type",
  502: "sensor_list_full",
  601: "rule_engine_full",
  607: "condition_error",
  608: "action_error",
  901: "internal_error",
  950: "not_connected",
  951: "bridge_busy",
} as const;

export type DeconzErrorCode = (typeof DECONZ_ERROR_CODES)[keyof typeof DECONZ_ERROR_CODES];

/** One error a gateway reports, as found in `ApiError.details.errors`. */
export interface DeconzErrorItem {
  type: number;
  address: string;
  description: string;
}

/**
 * `details` of an `ApiError` whose `kind` is `deconz`: the first error, and
 * every error of the response.
 */
export interface DeconzErrorDetails extends DeconzErrorItem {
  errors: DeconzErrorItem[];
}

/** The `code` of a deCONZ error type; unknown types become `deconz_<type>`. */
export function deconzErrorCode(type: number): string {
  return (DECONZ_ERROR_CODES as Record<number, string>)[type] ?? `deconz_${type}`;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type ListItem = { success: unknown } | { error: unknown };

/** A Hue-style list: `[{ "success": … }, { "error": { type, address, description } }]`. */
function isHueList(body: unknown): body is ListItem[] {
  return (
    Array.isArray(body) &&
    body.length > 0 &&
    body.every(
      (item) =>
        isObject(item) &&
        Object.keys(item).length === 1 &&
        ("success" in item || ("error" in item && isObject(item.error))),
    )
  );
}

function errorItem(value: unknown): DeconzErrorItem {
  const error = isObject(value) ? value : {};
  const type = Number(error.type);
  return {
    type: Number.isFinite(type) ? type : 0,
    address: typeof error.address === "string" ? error.address : "",
    description: typeof error.description === "string" ? error.description : "",
  };
}

const decodeSegment = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/** The decoded segments of a path: the plugin answers with ids as written (`00:11:…`). */
const segmentsOf = (path: string) => path.split("/").filter(Boolean).map(decodeSegment);

/**
 * The key of one success entry, relative to the request's path: the plugin
 * answers `PUT /lights/1/state` with `/lights/1/state/on`, and
 * `POST /config/update` with `/config/swupdate2/state`.
 */
function relativeKey(key: string, path: string): string[] {
  if (!key.startsWith("/")) return [key];
  const keySegments = segmentsOf(key);
  const pathSegments = segmentsOf(path.split("?")[0]!);
  let common = 0;
  while (
    common < keySegments.length - 1 &&
    common < pathSegments.length &&
    keySegments[common] === pathSegments[common]
  ) {
    common++;
  }
  return keySegments.slice(common);
}

function setPath(target: Record<string, unknown>, keys: string[], value: unknown) {
  let node = target;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(node[key])) node[key] = {};
    node = node[key] as Record<string, unknown>;
  }
  node[keys.at(-1)!] = value;
}

/**
 * Merges the successes of a Hue-style list into one object, keys relative to
 * the request's path. Successes that are not objects (`"/lights/1 deleted"`)
 * are returned as they are: alone, or as an array.
 */
function normalizeSuccesses(successes: unknown[], path: string): unknown {
  if (successes.every(isObject)) {
    const result: Record<string, unknown> = {};
    for (const success of successes) {
      for (const [key, value] of Object.entries(success)) {
        setPath(result, relativeKey(key, path), value);
      }
    }
    return result;
  }
  return successes.length === 1 ? successes[0] : successes;
}

export interface InterpretContext {
  method: string;
  url: string;
  path: string;
  status: number;
  raw: boolean;
}

function deconzApiError(
  errors: DeconzErrorItem[],
  context: InterpretContext,
  partial: unknown,
): ApiError {
  const first = errors[0]!;
  const details: DeconzErrorDetails = { ...first, errors };
  const isPartial = partial !== undefined;
  return new ApiError({
    kind: "deconz",
    code: deconzErrorCode(first.type),
    message: `${isPartial ? "Partial success: " : ""}${first.description || "deCONZ error"} (${first.address || "/"}, type ${first.type}).`,
    status: context.status,
    details,
    partial,
    method: context.method,
    url: context.url,
  });
}

/**
 * Reads a gateway body: throws the errors it reports, whatever the status (the
 * Hue and Echo modes rewrite every status to 200), and normalizes a Hue-style
 * list of successes unless `raw` is set.
 */
export function interpretBody(body: unknown, context: InterpretContext): unknown {
  if (!isHueList(body)) return body;
  const errors = body.filter((item) => "error" in item).map((item) => errorItem(item.error));
  const successes = body.filter((item) => "success" in item).map((item) => item.success);
  if (errors.length > 0) {
    const partial =
      successes.length > 0
        ? context.raw
          ? body.filter((item) => "success" in item)
          : normalizeSuccesses(successes, context.path)
        : undefined;
    throw deconzApiError(errors, context, partial);
  }
  return context.raw ? body : normalizeSuccesses(successes, context.path);
}

/** The `ApiError` of a non-2xx gateway response. */
export async function gatewayError(response: Response, context: InterpretContext) {
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (isHueList(body)) {
    try {
      interpretBody(body, context);
    } catch (error) {
      if (error instanceof ApiError) return error;
      throw error;
    }
  }
  return new ApiError({
    kind: "http",
    message:
      `${context.method} ${context.url} failed with HTTP ${response.status} ${response.statusText}`.trim(),
    status: response.status,
    details: text.slice(0, 500) || undefined,
    method: context.method,
    url: context.url,
  });
}
