import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { bundleHash, ddfBundle } from "../../api-client/test/support/gateway/ddf-bundle.ts";
import { FAKE_API_KEY, fakeNetwork, gatewayAt, gatewaySetup } from "./gateway-support.js";
import { runCli, type CliRunOptions } from "./support.js";

const gwUrl = "http://192.0.2.10";

/** A fake gateway reached through DDF_GATEWAY_URL + DDF_GATEWAY_API_KEY, and a CLI bound to it. */
function setup() {
  const gateway = gatewayAt(gwUrl);
  const network = fakeNetwork([gateway]);
  const cli = (args: string[], options: CliRunOptions = {}) =>
    runCli(args, {
      fetch: network.fetch,
      ...options,
      env: { DDF_GATEWAY_URL: gwUrl, DDF_GATEWAY_API_KEY: FAKE_API_KEY, ...options.env },
    });
  /** The requests sent to the gateway, as `METHOD /path` after `/api/<key>`. */
  const calls = () =>
    network.requests.map(
      (request) =>
        `${request.method} ${decodeURIComponent(new URL(request.url).pathname).replace(`/api/${FAKE_API_KEY}`, "")}`,
    );
  return { gateway, network, cli, calls };
}

/** Adds a light to the fake gateway, a copy of light 2 under another name. */
function addLight(gateway: ReturnType<typeof setup>["gateway"], id: string, name: string) {
  const lights = gateway.plugin.get("/lights") as Record<string, object>;
  gateway.plugin.set("/lights", { ...lights, [id]: { ...lights["2"], name } });
}

describe("gateway group", () => {
  it("lists the lights with `gw light list`", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "list", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(Object.keys(result.json() as object)).toEqual(["1", "2"]);
  });

  it("exposes one group per client module, commands in kebab-case, without internal endpoints", async () => {
    const { cli } = setup();

    const result = await cli(["gateway", "--help", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    const tree = result.json() as {
      aliases: string[];
      commands: Array<{ name: string; commands?: Array<{ name: string; destructive: boolean }> }>;
    };
    expect(tree.aliases).toEqual(["gw"]);
    expect(tree.commands.map((module) => module.name)).toEqual([
      "config",
      "light",
      "sensor",
      "group",
      "scene",
      "device",
      "ddf",
      "alarm-system",
      "rule",
      "schedule",
      "resourcelink",
      "touchlink",
      "userparameter",
      "capabilities",
      "info",
      "watch",
      "api",
    ]);
    const commands = (module: string) =>
      tree.commands.find((entry) => entry.name === module)!.commands!.map((entry) => entry.name);
    expect(commands("light")).toContain("set-state");
    expect(commands("alarm-system")).toContain("arm-away");
    for (const internal of ["create-api-key", "get-challenge", "delete-api-key", "upload-backup"]) {
      expect(commands("config")).not.toContain(internal);
    }
    expect(JSON.stringify(tree)).not.toMatch(/fileupload|challenge/);
    const remove = tree.commands
      .find((entry) => entry.name === "light")!
      .commands!.find((entry) => entry.name === "delete")!;
    expect(remove.destructive).toBe(true);
  });
});

describe("gateway resource names", () => {
  it("resolves a light by its exact name, case-insensitively, and sends scalar flags as the body", async () => {
    const { cli, network } = setup();

    const result = await cli([
      "gw",
      "light",
      "set-state",
      "ceiling",
      "--on",
      "--bri",
      "128",
      "--json",
    ]);

    expect(result.code, result.stderr).toBe(0);
    const put = network.requests.find((request) => request.method === "PUT")!;
    expect(new URL(put.url).pathname).toBe(`/api/${FAKE_API_KEY}/lights/2/state`);
    expect(await put.json()).toEqual({ on: true, bri: 128 });
  });

  it("resolves a unique part of a name, and a uniqueid", async () => {
    const { cli, calls } = setup();

    const part = await cli(["gw", "light", "get", "eil", "--json"]);
    const uniqueid = await cli(["gw", "light", "get", "00:17:88:00:00:00:00:02-0b", "--json"]);

    expect(part.code, part.stderr).toBe(0);
    expect(uniqueid.code, uniqueid.stderr).toBe(0);
    expect(calls().filter((call) => call.startsWith("GET /lights/"))).toEqual([
      "GET /lights/2",
      "GET /lights/2",
    ]);
  });

  it("fails with code 2 and the candidates when a name is ambiguous", async () => {
    const { cli, gateway } = setup();
    addLight(gateway, "3", "Ceiling 2");

    const result = await cli(["gw", "light", "get", "ceil", "--json"]);

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({
      kind: "usage",
      code: "ambiguous_name",
      candidates: [
        { id: "2", name: "Ceiling" },
        { id: "3", name: "Ceiling 2" },
      ],
    });
  });

  it("lists the candidates in human output too", async () => {
    const { cli, gateway } = setup();
    addLight(gateway, "3", "Ceiling 2");

    const result = await cli(["gw", "light", "get", "ceil", "--output", "human"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Candidates: Ceiling (2), Ceiling 2 (3)");
  });

  it("refuses part of a name for a destructive command, even with --yes", async () => {
    const { cli, calls } = setup();

    const result = await cli(["gw", "light", "delete", "ceil", "--yes", "--json"]);

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({
      code: "exact_name_required",
      candidates: [{ id: "2", name: "Ceiling" }],
    });
    expect(calls()).not.toContain("DELETE /lights/2");
  });

  it("fails with code 4 when nothing matches", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "get", "Kitchen", "--json"]);

    expect(result.code).toBe(4);
    expect(result.error().error).toMatchObject({ kind: "usage", code: "resource_not_found" });
  });

  it("designates a device by its uniqueid, without looking it up", async () => {
    const { cli, calls } = setup();

    const result = await cli(["gw", "device", "get", "00:17:88:00:00:00:00:02", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(calls()).toEqual(["GET /devices/00:17:88:00:00:00:00:02"]);
  });
});

describe("gateway safety", () => {
  it("asks before a destructive command in a terminal", async () => {
    const { cli, calls } = setup();

    const refused = await cli(["gw", "light", "delete", "Ceiling"], { tty: true, answers: ["n"] });
    const accepted = await cli(["gw", "light", "delete", "Ceiling"], { tty: true, answers: ["y"] });

    expect(refused.code).not.toBe(0);
    expect(accepted.code, accepted.stderr).toBe(0);
    expect(calls().filter((call) => call.startsWith("DELETE"))).toEqual(["DELETE /lights/2"]);
  });

  it("refuses a destructive command outside a terminal without --yes (code 2)", async () => {
    const { cli, calls } = setup();

    const result = await cli(["gw", "light", "delete", "2", "--json"]);

    expect(result.code).toBe(2);
    expect(calls()).toEqual([]);
  });

  it("--read-only refuses every write, raw `api` paths included, with kind policy", async () => {
    const { cli, calls } = setup();

    const generated = await cli(["gw", "light", "set-state", "2", "--on", "--read-only", "--json"]);
    const raw = await cli(
      ["gw", "api", "PUT", "/lights/2/state", "--body", '{"on":true}', "--json"],
      {
        env: { DDF_READ_ONLY: "1" },
      },
    );
    const read = await cli(["gw", "light", "get", "2", "--read-only", "--json"]);

    for (const result of [generated, raw]) {
      expect(result.code).toBe(2);
      expect(result.error().error).toMatchObject({ kind: "policy", code: "read_only" });
      expect(result.error().error.hint).toBeTruthy();
    }
    expect(read.code, read.stderr).toBe(0);
    expect(calls().filter((call) => !call.startsWith("GET"))).toEqual([]);
  });
});

describe("gateway target", () => {
  it("takes -g, --gateway anywhere after `gateway`", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli } = await gatewaySetup(fakeNetwork([gateway]).fetch);
    await cli(["auth", "login", "--url", gwUrl, "--api-key-stdin", "--name", "home", "--json"], {
      stdin: `${FAKE_API_KEY}\n`,
    });

    for (const args of [
      ["gw", "-g", "home", "light", "list", "--json"],
      ["gw", "light", "-g", "home", "list", "--json"],
      ["gw", "light", "list", "--gateway", "home", "--json"],
    ]) {
      const result = await cli(args);
      expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
    }
    const unknown = await cli(["gw", "light", "list", "-g", "office", "--json"]);
    expect(unknown.code).toBe(4);
  });

  it("fails with code 3 and the `auth login` hint without a gateway", async () => {
    const result = await runCli(["gw", "light", "list", "--json"]);

    expect(result.code).toBe(3);
    expect(result.error().error).toMatchObject({ kind: "auth", code: "no_gateway" });
    expect(result.error().error.hint).toContain("auth login");
  });
});

describe("gateway response mismatch", () => {
  /** A gateway whose light 1 has a key its schema does not know. */
  function withUnknownKey() {
    const context = setup();
    const lights = context.gateway.plugin.get("/lights") as Record<string, object>;
    context.gateway.plugin.set("/lights", {
      ...lights,
      "1": { ...lights["1"], unknownkey: "0x78C4" },
    });
    return context;
  }

  it("warns with the count of differences and points to --verbose", async () => {
    const { cli } = withUnknownKey();

    const result = await cli(["gw", "light", "list"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe(
      `Warning: the response of GET ${gwUrl}/api/${FAKE_API_KEY}/lights does not match its schema (1 difference). Run with --verbose for the details.\n`,
    );
  });

  it("lists each difference with --verbose or DDF_VERBOSE=1", async () => {
    const { cli } = withUnknownKey();

    for (const [args, env] of [
      [["gw", "light", "list", "--verbose"], {}],
      [["--verbose", "gw", "light", "list"], {}],
      [["gw", "light", "list"], { DDF_VERBOSE: "1" }],
    ] as const) {
      const result = await cli([...args], { env });
      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr, args.join(" ")).toBe(
        `Warning: the response of GET ${gwUrl}/api/${FAKE_API_KEY}/lights does not match its schema (1 difference):\n  - 1.unknownkey: Unrecognized key\n`,
      );
    }
  });

  it("locates each difference by the path of its property, one line per unknown key", async () => {
    const { gateway, cli } = setup();
    const lights = gateway.plugin.get("/lights") as Record<string, object>;
    gateway.plugin.set("/lights", {
      ...lights,
      "2": { ...lights["2"], name: 42, unknownkey: "0x78C4", zclversion: 3 },
    });

    const result = await cli(["gw", "light", "list", "--verbose"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain("(3 differences):\n");
    expect(result.stderr).toContain("  - 2.unknownkey: Unrecognized key\n");
    expect(result.stderr).toContain("  - 2.zclversion: Unrecognized key\n");
    expect(result.stderr).toMatch(
      / {2}- 2\.name: Invalid input: expected string, received number\n/,
    );
  });

  it("prints the warning in yellow on a terminal, unless NO_COLOR", async () => {
    const { cli } = withUnknownKey();

    const colored = await cli(["gw", "light", "list"], { tty: true });
    const plain = await cli(["gw", "light", "list"], { tty: true, env: { NO_COLOR: "1" } });

    expect(colored.stderr).toMatch(/^\u001B\[33mWarning: .*\u001B\[39m\n$/);
    expect(plain.stderr).toMatch(/^Warning: /);
  });
});

describe("gateway exit codes", () => {
  it("gives 3 when the gateway refuses the API key", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "list", "--json"], {
      env: { DDF_GATEWAY_API_KEY: "REFUSED" },
    });

    expect(result.code).toBe(3);
    expect(result.error().error.hint).toContain("auth login");
  });

  it("gives 4 for a resource the gateway does not have", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "api", "GET", "/lights/99", "--json"]);

    expect(result.code).toBe(4);
  });

  it("gives 5 when the gateway cannot be reached", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "list", "--json"], {
      env: { DDF_GATEWAY_URL: "http://192.0.2.99" },
    });

    expect(result.code).toBe(5);
    expect(result.error().error.kind).toBe("network");
  });

  it("gives 2 when the parameters fail validation", async () => {
    const { cli, calls } = setup();

    const result = await cli(["gw", "light", "set-state", "2", "--bri", "999", "--json"]);

    expect(result.code).toBe(2);
    expect(calls().filter((call) => call.startsWith("PUT"))).toEqual([]);
  });

  it("gives 4 for a missing resource in hue mode, where the gateway answers 200", async () => {
    const { cli, gateway } = setup();
    gateway.plugin.mode = "hue";

    const result = await cli(["gw", "api", "GET", "/lights/99", "--json"]);

    expect(result.code).toBe(4);
    expect(result.error().error.code).toBe("resource_not_available");
  });

  it("gives 6 on a partial success, with what was applied in the hint", async () => {
    const { cli } = setup();

    // The fixture's light 2 has no `hue`: the gateway refuses that field only.
    const result = await cli(["gw", "light", "set-state", "2", "--on", "--hue", "100", "--json"]);

    expect(result.code).toBe(6);
    expect(result.error().error).toMatchObject({ kind: "deconz", code: "parameter_not_available" });
    expect(result.error().error.hint).toContain('"on":true');
  });
});

describe("gateway api", () => {
  it("calls a raw path under /api/<key>, and prints JSON even in human mode", async () => {
    const { cli, calls } = setup();

    const result = await cli(["gw", "api", "GET", "/lights/2"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toMatchObject({ name: "Ceiling" });
    expect(calls()).toEqual(["GET /lights/2"]);
  });

  it("takes the HTTP method in lower case too", async () => {
    const { cli, calls } = setup();

    const result = await cli(["gw", "api", "get", "/lights/2"]);

    expect(result.code, result.stderr).toBe(0);
    expect(calls()).toEqual(["GET /lights/2"]);
  });

  it("calls a named endpoint with --param and --body from stdin, normalized unless --raw", async () => {
    const { cli } = setup();

    const normalized = await cli(
      ["gw", "api", "light.setState", "--param", "id=2", "--body", "-"],
      {
        stdin: '{"on":true}',
      },
    );
    const raw = await cli([
      "gw",
      "api",
      "light.setState",
      "--param",
      "id=2",
      "--body",
      '{"on":false}',
      "--raw",
    ]);

    expect(normalized.code, normalized.stderr).toBe(0);
    expect(normalized.json()).toEqual({ on: true });
    expect(raw.code, raw.stderr).toBe(0);
    expect(raw.json()).toEqual([{ success: { "/lights/2/state/on": false } }]);
  });

  it("validates a named endpoint's parameters (code 2)", async () => {
    const { cli, calls } = setup();

    const result = await cli([
      "gw",
      "api",
      "light.setState",
      "--param",
      "id=2",
      "--param",
      "bri=999",
    ]);

    expect(result.code).toBe(2);
    expect(calls()).toEqual([]);
  });
});

describe("gateway bodies and paths", () => {
  const transitions = [{ localtime: "T06:00", heatsetpoint: 2100 }];

  it("sends a whole JSON body that is a list with --body (thermostat schedule)", async () => {
    const { cli, network } = setup();

    const result = await cli([
      "gw",
      "sensor",
      "set-schedule",
      "2",
      "W127",
      "--body",
      JSON.stringify(transitions),
      "--json",
    ]);

    expect(result.code, result.stderr).toBe(0);
    const post = network.requests.find((request) => request.method === "POST")!;
    expect(await post.json()).toEqual(transitions);
  });

  it("describes a whole JSON body by its own schema in --help --json", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "sensor", "set-schedule", "--help", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    const help = result.json() as { body: { type: string }; arguments: Array<{ name: string }> };
    expect(help.body.type).toBe("array");
    expect(help.arguments.map((argument) => argument.name)).toEqual(["id", "weekdays"]);
  });

  it("sends any JSON value as a whole body (user parameter), and validates it (code 2)", async () => {
    const { cli, gateway } = setup();

    const created = await cli([
      "gw",
      "userparameter",
      "create",
      "--body",
      '{"dark":false}',
      "--json",
    ]);
    const missing = await cli(["gw", "sensor", "set-schedule", "2", "W127", "--json"]);

    expect(created.code, created.stderr).toBe(0);
    expect(created.json()).toEqual({ id: "1" });
    expect(gateway.plugin.get("/userparameter")).toMatchObject({ "1": '{"dark":false}' });
    expect(missing.code).toBe(2);
  });

  it("sends a whole JSON body with `api` and a named endpoint", async () => {
    const { cli, network } = setup();

    const result = await cli([
      "gw",
      "api",
      "sensor.setSchedule",
      "--param",
      "id=2",
      "--param",
      "weekdays=W1",
      "--body",
      JSON.stringify(transitions),
    ]);

    expect(result.code, result.stderr).toBe(0);
    const post = network.requests.find((request) => request.method === "POST")!;
    expect(await post.json()).toEqual(transitions);
  });

  it("takes a path parameter spanning several segments (introspection item)", async () => {
    const { cli, calls } = setup();

    const result = await cli([
      "gw",
      "device",
      "introspect-item",
      "00:15:8d:00:00:00:00:03-01-0406",
      "state/presence",
      "--json",
    ]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toEqual({ type: "bool" });
    expect(calls()).toEqual([
      "GET /devices/00:15:8d:00:00:00:00:03-01-0406/state/presence/introspect",
    ]);
  });
});

describe("gateway ddf upload", () => {
  async function bundles() {
    const dir = await mkdtemp(join(tmpdir(), "ddf-cli-gw-upload-"));
    const good = new Uint8Array(await ddfBundle({ product: "Plug" }).arrayBuffer());
    await writeFile(join(dir, "plug.ddb"), good);
    await writeFile(join(dir, "broken.ddb"), "not a bundle");
    return { dir, hash: bundleHash(good)! };
  }

  it("uploads each file and gives one result per file; code 6 when only some succeed", async () => {
    const { cli } = setup();
    const { dir, hash } = await bundles();

    const result = await cli(["gw", "ddf", "upload", "plug.ddb", "broken.ddb", "--json"], {
      cwd: dir,
    });

    expect(result.code, result.stderr).toBe(6);
    expect(result.json()).toEqual({
      results: [
        { file: "plug.ddb", success: true, id: hash },
        {
          file: "broken.ddb",
          success: false,
          error: { code: "invalid_ddf_bundle", message: expect.any(String) },
        },
      ],
    });
  });

  it("still gives a result per file, code 6, when the gateway stops answering mid-way", async () => {
    const { network } = setup();
    const { dir, hash } = await bundles();
    await writeFile(join(dir, "sensor.ddb"), await ddfBundle({ product: "Sensor" }).bytes());
    let posts = 0;
    const fetch = ((input, init) =>
      new Request(input, init).method === "POST" && ++posts === 2
        ? Promise.reject(new TypeError("fetch failed"))
        : network.fetch(input, init)) as typeof globalThis.fetch;

    const result = await runCli(
      ["gw", "ddf", "upload", "plug.ddb", "sensor.ddb", "broken.ddb", "--json"],
      { cwd: dir, fetch, env: { DDF_GATEWAY_URL: gwUrl, DDF_GATEWAY_API_KEY: FAKE_API_KEY } },
    );

    expect(result.code, result.stderr).toBe(6);
    expect(result.json()).toEqual({
      results: [
        { file: "plug.ddb", success: true, id: hash },
        {
          file: "sensor.ddb",
          success: false,
          error: { code: "request_failed", message: expect.any(String) },
        },
        {
          file: "broken.ddb",
          success: false,
          error: { code: "not_sent", message: expect.any(String) },
        },
      ],
    });
  });

  it("downloads a bundle back as <hash>.ddb", async () => {
    const { cli } = setup();
    const { dir, hash } = await bundles();
    await cli(["gw", "ddf", "upload", "plug.ddb", "--json"], { cwd: dir });

    const result = await cli(["gw", "ddf", "get-bundle", hash, "--json"], { cwd: dir });

    expect(result.code, result.stderr).toBe(0);
    expect(await readFile(join(dir, `${hash}.ddb`))).toEqual(await readFile(join(dir, "plug.ddb")));
  });

  it("is refused by --read-only", async () => {
    const { cli, calls } = setup();
    const { dir } = await bundles();

    const result = await cli(["gw", "ddf", "upload", "plug.ddb", "--read-only", "--json"], {
      cwd: dir,
    });

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({ kind: "policy", code: "read_only" });
    expect(calls()).toEqual([]);
  });
});

describe("gateway output and help", () => {
  it("prints a list keyed by id as a table of its display columns", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "list", "--output", "human"]);

    expect(result.code, result.stderr).toBe(0);
    const lines = result.stdout.trim().split("\n");
    expect(lines[0]).toMatch(/^id\s+name\s+type\s+manufacturername\s+modelid$/);
    expect(lines[2]).toMatch(/^2\s+Ceiling\s+Extended color light\s+Philips\s+LCT015$/);
  });

  it("generates --help from the description, the schemas and the samples", async () => {
    const { cli } = setup();

    const result = await cli(["gw", "light", "update", "--help"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Rename a light or change its attributes.");
    expect(result.stdout).toContain("--reverse");
    expect(result.stdout).toContain("ddf-tools gateway light update 1 --name Ceiling");
    expect(result.stdout).not.toMatch(/\.cpp|rest_/);
  });

  it("reads a secret field from stdin only (alarm PIN)", async () => {
    const { cli, network } = setup();

    const inline = await cli([
      "gw",
      "alarm-system",
      "disarm",
      "1",
      "--body",
      '{"code0":"1234"}',
      "--json",
    ]);
    const stdin = await cli(["gw", "alarm-system", "disarm", "1", "--code0-stdin", "--json"], {
      stdin: "1234\n",
    });

    expect(inline.code).toBe(2);
    expect(inline.error().error.code).toBe("secret_in_argument");
    expect(stdin.code, stdin.stderr).toBe(0);
    const put = network.requests.find((request) => request.method === "PUT")!;
    expect(await put.json()).toEqual({ code0: "1234" });
  });
});
