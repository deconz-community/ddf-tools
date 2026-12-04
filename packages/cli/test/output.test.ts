import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { runCli } from "./support.js";

/** A store that answers every request with `body`. */
const answering = (body: unknown) => async () => Response.json(body);
const healthy = answering({ status: "healthy" });

const page = {
  items: [
    {
      id: "b1",
      ddf_uuid: "u1",
      vendor: "IKEA",
      product: "Starkvind",
      version_deconz: "2.28.0",
      info: null,
      user_created: null,
      source_last_modified: "2024-01-01T00:00:00.000Z",
      content_hash: "hash",
      deprecation_message: null,
      device_identifiers: [],
      signatures: [],
    },
  ],
  total_count: 1,
  page: 1,
  limit: 20,
};

describe("output format", () => {
  async function formatOf(args: string[], env: Record<string, string> = {}) {
    const result = await runCli(["store", "health", "get", ...args], { fetch: healthy, env });
    expect(result.code).toBe(0);
    return result.stdout.startsWith("{") ? "json" : "human";
  }

  it("prefers the flag, then DDF_OUTPUT, then settings, then human", async () => {
    const configDir = await mkdtemp(join(tmpdir(), "ddf-cli-output-"));
    const saved = { DDF_TOOLS_CONFIG_DIR: configDir };

    expect(await formatOf([], saved)).toBe("human");
    expect((await runCli(["settings", "set", "output", "json"], { env: saved })).code).toBe(0);
    expect(await formatOf([], saved)).toBe("json");
    expect(await formatOf([], { ...saved, DDF_OUTPUT: "human" })).toBe("human");
    expect(await formatOf(["--output", "json"], { ...saved, DDF_OUTPUT: "human" })).toBe("json");
    expect(await formatOf(["--json"], { DDF_OUTPUT: "human" })).toBe("json");
    expect(await formatOf(["--output", "human"], { DDF_OUTPUT: "json" })).toBe("human");
  });

  it("accepts the output flags at any level", async () => {
    expect(await formatOf([])).toBe("human");
    for (const args of [
      ["--json", "store", "health", "get"],
      ["store", "--output", "json", "health", "get"],
      ["store", "health", "--json", "get"],
    ]) {
      const result = await runCli(args, { fetch: healthy });
      expect(result.stdout, args.join(" ")).toBe('{\n  "status": "healthy"\n}\n');
    }
  });

  it("refuses an unknown format, from the flag or from DDF_OUTPUT", async () => {
    const flag = await runCli(["store", "health", "get", "--output", "xml"], { fetch: healthy });
    const env = await runCli(["store", "health", "get"], {
      fetch: healthy,
      env: { DDF_OUTPUT: "xml" },
    });

    expect(flag.code).toBe(2);
    expect(env.code).toBe(2);
    expect(env.stderr).toContain("DDF_OUTPUT");
  });
});

describe("human output", () => {
  it("prints a page as a table of the endpoint's display columns", async () => {
    const result = await runCli(["store", "bundle", "search"], { fetch: answering(page) });

    expect(result.stdout).toBe(
      [
        "id  vendor  product    version_deconz  source_last_modified",
        "b1  IKEA    Starkvind  2.28.0          2024-01-01T00:00:00.000Z",
        "",
        "total_count  1",
        "page         1",
        "limit        20",
        "",
      ].join("\n"),
    );
    expect(result.stderr).toBe("");
  });

  it("prints an object as a flattened key/value list", async () => {
    const result = await runCli(["store", "bundle", "get", "b1"], {
      fetch: answering({
        id: "b1",
        info: null,
        device_identifiers: [{ manufacturer: "IKEA", model: "X" }],
        signatures: [],
      }),
    });

    expect(result.stdout).toBe(
      [
        "id                                 b1",
        "info                               null",
        "device_identifiers.0.manufacturer  IKEA",
        "device_identifiers.0.model         X",
        "signatures                         []",
        "",
      ].join("\n"),
    );
  });

  it("uses colors only on a terminal, and never with NO_COLOR", async () => {
    const args = ["store", "health", "get"];
    const plain = await runCli(args, { fetch: healthy });
    const terminal = await runCli(args, { fetch: healthy, tty: true });
    const noColor = await runCli(args, { fetch: healthy, tty: true, env: { NO_COLOR: "1" } });

    expect(plain.stdout).toBe("status  healthy\n");
    expect(terminal.stdout).toContain("\u001B[1mstatus\u001B[22m");
    expect(noColor.stdout).toBe("status  healthy\n");
  });
});

describe("the closest output flag", () => {
  it("wins, whether it is --json or --output", async () => {
    const fetch = (async () => Response.json({ status: "healthy" })) as typeof globalThis.fetch;

    const human = await runCli(["--json", "store", "health", "get", "--output", "human"], {
      fetch,
    });
    const json = await runCli(["--output", "human", "store", "health", "get", "--json"], { fetch });

    expect(human.stdout).not.toMatch(/^\{/);
    expect(json.json()).toEqual({ status: "healthy" });
  });
});

describe("ddf-tools --help", () => {
  it("lists every exit code, 0 to 7", async () => {
    const result = await runCli(["--help"]);

    expect(result.code).toBe(0);
    const table = result.stdout.slice(result.stdout.indexOf("Exit codes:"));
    expect(
      table
        .split("\n")
        .slice(1, 9)
        .map((line) => line.trim().split(/\s+/)[0]),
    ).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
    expect(table).toMatch(/^\s+7\s+.*--until/m);
  });
});
