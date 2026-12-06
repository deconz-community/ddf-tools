import { describe, expect, it } from "vite-plus/test";
import { FAKE_API_KEY } from "./gateway-support.js";
import { runCli } from "./support.js";

const gwUrl = "http://192.0.2.10";

describe("secrets in errors and warnings", () => {
  /** A gateway at `gwUrl` that refuses every request with a 404 naming its URL. */
  function failing() {
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      return Response.json(
        [
          {
            error: {
              type: 3,
              address: new URL(request.url).pathname,
              description: `resource, ${request.url}, not available`,
            },
          },
        ],
        { status: 404 },
      );
    }) as typeof globalThis.fetch;
    const env = { DDF_GATEWAY_URL: gwUrl, DDF_GATEWAY_API_KEY: FAKE_API_KEY };
    return (args: string[]) => runCli(args, { fetch, env });
  }

  it("redacts the secrets of an error message", async () => {
    const result = await failing()(["gw", "api", "GET", "/lights/99"]);

    expect(result.code).not.toBe(0);
    expect(result.stderr).not.toBe("");
    expect(result.stderr).not.toContain(FAKE_API_KEY);
  });

  it("shows them with --show-secrets", async () => {
    const plain = await failing()(["gw", "api", "GET", "/lights/99", "--json"]);
    const shown = await failing()(["gw", "api", "GET", "/lights/99", "--json", "--show-secrets"]);

    expect(plain.stderr).toContain("<redacted>");
    expect(shown.stderr).toContain(FAKE_API_KEY);
  });

  it("shows them with --show-secrets at any level, for a generated command", async () => {
    for (const args of [
      ["gw", "light", "get", "1", "--show-secrets"],
      ["--show-secrets", "gw", "light", "get", "1"],
      ["gw", "--show-secrets", "light", "get", "1"],
    ]) {
      const plain = await failing()(args.filter((arg) => arg !== "--show-secrets"));
      const shown = await failing()(args);

      expect(plain.stderr, args.join(" ")).not.toContain(FAKE_API_KEY);
      expect(shown.stderr, args.join(" ")).toContain(FAKE_API_KEY);
    }
  });
});
