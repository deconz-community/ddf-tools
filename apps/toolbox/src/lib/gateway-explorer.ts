import * as gateway from "@deconz-community/api-client/gateway";
import type { EndpointDefinition, ParamDefinition } from "@deconz-community/api-client/gateway";

/** One route of the REST explorer: an endpoint of `/gateway`, named `<module>.<export>`. */
export interface ExplorerEndpoint {
  id: string;
  module: string;
  name: string;
  endpoint: EndpointDefinition;
}

function isEndpoint(value: unknown): value is EndpointDefinition {
  return (
    typeof value === "object" &&
    value !== null &&
    "method" in value &&
    "path" in value &&
    "params" in value &&
    "response" in value &&
    "category" in value
  );
}

let cache: ExplorerEndpoint[] | undefined;

/**
 * Every non-`internal` endpoint of `@deconz-community/api-client/gateway`.
 * The modules are read from the entry point, so a new module shows up without
 * changing the toolbox.
 */
export function explorerEndpoints(): ExplorerEndpoint[] {
  if (cache) return cache;
  const entries: ExplorerEndpoint[] = [];
  const seen = new Set<EndpointDefinition>();
  for (const [module, exports] of Object.entries(gateway)) {
    if (typeof exports !== "object" || exports === null) continue;
    for (const [name, endpoint] of Object.entries(exports)) {
      if (!isEndpoint(endpoint) || endpoint.internal || seen.has(endpoint)) continue;
      seen.add(endpoint);
      entries.push({ id: `${module}.${name}`, module, name, endpoint });
    }
  }
  cache = entries;
  return entries;
}

export function findExplorerEndpoint(id: string): ExplorerEndpoint | undefined {
  return explorerEndpoints().find((entry) => entry.id === id);
}

/** How the REST explorer lets the user type a parameter. */
export type ParamInput =
  | { kind: "file" }
  | { kind: "text" }
  | { kind: "number" }
  | { kind: "boolean" }
  | { kind: "select"; options: (string | number)[] }
  | { kind: "json" };

interface SchemaDef {
  type: string;
  innerType?: { def: SchemaDef };
  in?: { def: SchemaDef };
  entries?: Record<string, string | number>;
}

/** The schema under its `optional`, `nullable`, `default` and transform wrappers. */
function unwrap(def: SchemaDef): SchemaDef {
  if (def.innerType) return unwrap(def.innerType.def);
  if (def.type === "pipe" && def.in) return unwrap(def.in.def);
  return def;
}

export function paramInput(param: ParamDefinition): ParamInput {
  if (param.in === "form") return { kind: "file" };
  const def = unwrap((param.schema as unknown as { def: SchemaDef }).def);
  switch (def.type) {
    case "string":
      return { kind: "text" };
    case "number":
    case "int":
      return { kind: "number" };
    case "boolean":
      return { kind: "boolean" };
    case "enum":
      return { kind: "select", options: Object.values(def.entries ?? {}) };
    default:
      return { kind: "json" };
  }
}
