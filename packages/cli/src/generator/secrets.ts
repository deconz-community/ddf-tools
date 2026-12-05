import type { EndpointDefinition } from "@deconz-community/api-client/store";
import { usageError } from "../core/errors";
import { kebabCase } from "./parameters";

/** What a secret value is replaced with in output. */
export const MASKED = "********";

/** The names of the fields marked `secret` on any parameter of `endpoints` (`private_key`). */
export function secretFieldsOf(endpoints: Iterable<EndpointDefinition>): Set<string> {
  const fields = new Set<string>();
  for (const endpoint of endpoints) {
    for (const [name, param] of Object.entries(endpoint.params)) {
      if (param.secret) fields.add(name);
    }
  }
  return fields;
}

/** A zod schema as seen from inside: its definition, of any type. */
interface SchemaInternals {
  _zod: { def: { type: string } & Record<string, unknown> };
}

function isSchema(value: unknown): value is SchemaInternals {
  return typeof value === "object" && value !== null && "_zod" in value;
}

/**
 * The names of the object fields `schema` may output, at any depth. Walks the
 * schema itself: `z.toJSONSchema` gives the same names but costs tens of
 * milliseconds at startup, for every command the CLI generates.
 */
function propertyNames(schema: unknown, names = new Set<string>(), seen = new Set<unknown>()) {
  if (!isSchema(schema) || seen.has(schema)) return names;
  seen.add(schema);
  const def = schema._zod.def;
  if (def.type === "lazy") return propertyNames((def.getter as () => unknown)(), names, seen);
  if (def.type === "pipe") {
    // The output side, as `io: "output"` reads it; a transform has no shape.
    const out = def.out;
    const side = isSchema(out) && out._zod.def.type !== "transform" ? out : def.in;
    return propertyNames(side, names, seen);
  }
  if (def.type === "object") {
    for (const name of Object.keys(def.shape as object)) names.add(name);
  }
  for (const value of Object.values(def)) {
    if (Array.isArray(value)) for (const item of value) propertyNames(item, names, seen);
    else if (isSchema(value)) propertyNames(value, names, seen);
    else if (def.type === "object" && value === def.shape) {
      for (const field of Object.values(value as object)) propertyNames(field, names, seen);
    }
  }
  return names;
}

/** The field names of each endpoint's JSON response, kept: endpoints are constants. */
const responseFields = new WeakMap<EndpointDefinition, Set<string>>();

/** Whether an endpoint's JSON response has a field named like a secret. */
export function mayReturnSecrets(endpoint: EndpointDefinition, fields: Set<string>): boolean {
  if (endpoint.response.type !== "json" || fields.size === 0) return false;
  let names = responseFields.get(endpoint);
  if (!names) {
    names = propertyNames(endpoint.response.schema);
    responseFields.set(endpoint, names);
  }
  return [...names].some((name) => fields.has(name));
}

/** A copy of `data` where every secret field that holds a value reads `********`. */
export function maskSecrets(data: unknown, fields: Set<string>): unknown {
  if (fields.size === 0) return data;
  if (Array.isArray(data)) return data.map((item) => maskSecrets(item, fields));
  if (typeof data !== "object" || data === null) return data;
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [
      key,
      fields.has(key) && value !== null && value !== undefined
        ? MASKED
        : maskSecrets(value, fields),
    ]),
  );
}

/**
 * Refuses a secret given on the command line (inline `--body`, `--param`),
 * where it would land in the shell history and the process list.
 */
export function assertNoSecretArgument(
  values: Record<string, unknown> | undefined,
  fields: Set<string>,
  where: string,
  hint: (field: string) => string,
) {
  const field = Object.keys(values ?? {}).find((key) => fields.has(key));
  if (field === undefined) return;
  throw usageError(
    `${field} is a secret and cannot be given in ${where}.`,
    hint(field),
    "secret_in_argument",
  );
}

/** The flag that reads a secret parameter from stdin: `--private-key-stdin`. */
export function stdinFlag(field: string): string {
  return `--${kebabCase(field)}-stdin`;
}
