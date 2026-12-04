/**
 * Optional smoke test against a real gateway, skipped by default:
 *
 *   DDF_TEST_GATEWAY_URL=http://192.168.1.10:80 DDF_TEST_GATEWAY_API_KEY=… vp test run gateway-smoke
 *
 * It only reads: it replays the reads of `record-fixtures` (every request goes
 * through `readOnlyFetch`), then checks each body against the schema of the
 * matching gateway endpoint. Fields the schemas do not know are printed, not
 * failed on; any other mismatch fails.
 */
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { readOnlyFetch, recordFixtures } from "../scripts/record-fixtures/record.ts";
import * as gateway from "../src/gateway/index.js";
import type { EndpointDefinition } from "../src/gateway/index.js";

const url = process.env.DDF_TEST_GATEWAY_URL;
const apiKey = process.env.DDF_TEST_GATEWAY_API_KEY ?? "";

const reads = [
  gateway.config,
  gateway.light,
  gateway.sensor,
  gateway.group,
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
function endpointFor(path: string): EndpointDefinition | undefined {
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

describe.skipIf(!url)("gateway smoke test (DDF_TEST_GATEWAY_URL)", () => {
  it("reads the gateway and every body matches its endpoint's schema", async () => {
    const fixture = await recordFixtures({ url: url!, apiKey, eventsDuration: 0 });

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

    check("GET /api/config", gateway.config.getBasic.response.schema, fixture.basicConfig);
    for (const [path, body] of Object.entries(fixture.resources)) {
      const endpoint = endpointFor(path);
      if (endpoint?.response.type === "json") check(`GET ${path}`, endpoint.response.schema, body);
    }

    // The client itself reads the same through its endpoints.
    const client = gateway.createGatewayClient({
      baseUrl: url!,
      apiKey,
      fetch: readOnlyFetch(globalThis.fetch),
      onResponseMismatch: () => {},
    });
    await expect(client.request(gateway.config.get)).resolves.toHaveProperty("whitelist");

    if (unknown.length > 0) console.info(`Fields the schemas do not know:\n${unknown.join("\n")}`);
    expect(failures).toEqual([]);
  }, 120_000);
});
