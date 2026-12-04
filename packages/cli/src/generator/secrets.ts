import type { EndpointDefinition } from "@deconz-community/api-client/store";
import { z } from "zod";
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

function propertyNames(schema: unknown, names = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) {
    for (const item of schema) propertyNames(item, names);
  } else if (typeof schema === "object" && schema !== null) {
    for (const [key, value] of Object.entries(schema)) {
      if (key === "properties" && typeof value === "object" && value !== null) {
        for (const name of Object.keys(value)) names.add(name);
      }
      propertyNames(value, names);
    }
  }
  return names;
}

/** The field names of each endpoint's JSON response, kept: endpoints are constants and the schemas are costly to walk. */
const responseFields = new WeakMap<EndpointDefinition, Set<string>>();

/** Whether an endpoint's JSON response has a field named like a secret. */
export function mayReturnSecrets(endpoint: EndpointDefinition, fields: Set<string>): boolean {
  if (endpoint.response.type !== "json" || fields.size === 0) return false;
  let names = responseFields.get(endpoint);
  if (!names) {
    const schema = z.toJSONSchema(endpoint.response.schema, {
      io: "output",
      unrepresentable: "any",
    });
    names = propertyNames(schema);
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
