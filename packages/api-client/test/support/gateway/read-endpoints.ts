import type { z } from "zod";
import * as gateway from "../../../src/gateway/index.js";
import type { EndpointDefinition } from "../../../src/gateway/index.js";

const reads = [
  gateway.config,
  gateway.light,
  gateway.sensor,
  gateway.group,
  gateway.scene,
  gateway.device,
  gateway.ddf,
  gateway.alarmSystem,
  gateway.touchlink,
  gateway.userparameter,
  gateway.capabilities,
  gateway.info,
].flatMap((module) =>
  Object.values(module as Record<string, EndpointDefinition>).filter(
    (endpoint) => endpoint.method === "GET" && endpoint.response.type === "json",
  ),
);

/** The read endpoint whose path matches a recorded path (`/lights/2` → `light.get`). */
export function endpointFor(path: string): EndpointDefinition | undefined {
  const [pathname] = path.split("?");
  const segments = pathname!.split("/").filter(Boolean);
  return reads.find((endpoint) => {
    if (endpoint.path.startsWith("/api")) return false;
    const template = endpoint.path.split("/").filter(Boolean);
    return (
      template.length === segments.length &&
      template.every((part, index) => part.startsWith(":") || part === segments[index])
    );
  });
}

/**
 * Checks recorded bodies against the schemas of their endpoints. Fields the
 * schemas do not know go to `unknown`; any other mismatch to `failures`.
 */
export function checkBodies(basicConfig: unknown, resources: Record<string, unknown>) {
  const failures: string[] = [];
  const unknown: string[] = [];
  const check = (name: string, schema: z.ZodType, body: unknown) => {
    const parsed = schema.safeParse(body);
    if (parsed.success) return;
    for (const issue of parsed.error.issues) {
      const line = `${name} ${issue.path.join(".")}: ${issue.message}`;
      (issue.code === "unrecognized_keys" ? unknown : failures).push(line);
    }
  };
  check("GET /api/config", gateway.config.getBasic.response.schema, basicConfig);
  for (const [path, body] of Object.entries(resources)) {
    const endpoint = endpointFor(path);
    if (endpoint?.response.type === "json") check(`GET ${path}`, endpoint.response.schema, body);
  }
  return { failures, unknown };
}
