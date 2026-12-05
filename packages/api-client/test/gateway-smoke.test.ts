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
import { readOnlyFetch, recordFixtures } from "../scripts/record-fixtures/record.ts";
import * as gateway from "../src/gateway/index.js";
import { checkBodies } from "./support/gateway/read-endpoints.ts";

const url = process.env.DDF_TEST_GATEWAY_URL;
const apiKey = process.env.DDF_TEST_GATEWAY_API_KEY ?? "";

describe.skipIf(!url)("gateway smoke test (DDF_TEST_GATEWAY_URL)", () => {
  it("reads the gateway and every body matches its endpoint's schema", async () => {
    const fixture = await recordFixtures({ url: url!, apiKey, eventsDuration: 0 });

    const { failures, unknown } = checkBodies(fixture.basicConfig, fixture.resources);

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
