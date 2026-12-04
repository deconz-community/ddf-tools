import { Readable } from "node:stream";
import { defineEndpoint, type EndpointDefinition } from "../../api-client/src/core/endpoint.js";
import { Command, Option } from "commander";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { describeCommand } from "../src/core/catalogue.js";
import { createContext } from "../src/core/context.js";
import { CliError } from "../src/core/errors.js";
import { createGroupCommand, type EndpointGroup } from "../src/generator/group.js";

const setState = defineEndpoint({
  method: "PUT",
  path: "/lights/:id/state/:channel",
  category: "Lights",
  destructive: false,
  description: "Change a light's state.",
  params: {
    channel: { in: "path", schema: z.string(), description: "The channel.", sample: "main" },
    id: {
      in: "path",
      schema: z.string(),
      description: "The light.",
      sample: "1",
      resource: "light",
    },
    on: {
      in: "body",
      schema: z.boolean().optional(),
      description: "Turn on or off.",
      sample: true,
    },
    bri: {
      in: "body",
      schema: z.number().int().optional(),
      description: "Brightness.",
      sample: 128,
    },
    effect: {
      in: "body",
      schema: z.enum(["none", "colorloop"]).optional(),
      description: "The effect.",
    },
    xy: { in: "body", schema: z.array(z.number()).length(2).optional(), description: "Color." },
    secret_id: {
      in: "body",
      schema: z.string().optional(),
      description: "x",
      knownParam: "hidden",
    },
  },
  response: { type: "json", schema: z.unknown() },
});

const list = defineEndpoint({
  method: "GET",
  path: "/lights",
  category: "Lights",
  destructive: false,
  description: "List lights.",
  params: {
    ids: { in: "query", schema: z.array(z.string()).optional(), description: "Only these ids." },
  },
  response: { type: "json", schema: z.unknown() },
});

const remove = defineEndpoint({
  method: "DELETE",
  path: "/lights/:id",
  category: "Lights",
  destructive: true,
  description: "Delete a light.",
  params: { id: { in: "path", schema: z.string(), description: "The light." } },
  response: { type: "empty" },
});

const pair = defineEndpoint({
  method: "POST",
  path: "/pair",
  category: "Pairing",
  destructive: false,
  internal: true,
  description: "Internal.",
  params: {},
  response: { type: "empty" },
});

function fakeGroup(calls: Array<{ endpoint: EndpointDefinition; params: unknown; url?: string }>) {
  return {
    name: "fake",
    aliases: ["fk"],
    description: "A fake API.",
    modules: { light: { setState, list, delete: remove, notAnEndpoint: 42 }, pairing: { pair } },
    options: () => [new Option("-u, --url <url>", "The fake API")],
    connect: ({ option }) => ({
      request: async (endpoint, params) => {
        calls.push({ endpoint, params, url: option<string>("url") });
        return { done: true };
      },
    }),
    rawPathHelp: "relative to the fake root.",
  } satisfies EndpointGroup;
}

async function run(args: string[], options: { stdin?: string; env?: Record<string, string> } = {}) {
  const calls: Array<{ endpoint: EndpointDefinition; params: unknown; url?: string }> = [];
  let stdout = "";
  const context = createContext({
    fetch: globalThis.fetch,
    env: { DDF_TOOLS_CONFIG_DIR: "/nonexistent/ddf-tools-test", ...options.env },
    stdin: Readable.from(options.stdin === undefined ? [] : [options.stdin]),
    stdout: { write: (chunk: string) => void (stdout += chunk) },
    stderr: { write: () => undefined },
    isTTY: { stdin: false, stdout: false, stderr: false },
    platform: "linux",
    homedir: "/nonexistent",
    hostname: "test-host",
    cwd: "/nonexistent",
    prompt: async () => {
      throw new Error("No prompt in generator tests");
    },
    discoverSsdp: async () => [],
    sleep: async () => {},
    WebSocket: undefined,
    now: () => new Date(),
    setTimer: () => () => {},
    onInterrupt: () => () => {},
  });
  const group = createGroupCommand(fakeGroup(calls), context);
  const root = new Command("ddf-tools").enablePositionalOptions().exitOverride();
  root.addCommand(group);
  for (const command of [group, ...group.commands, ...group.commands.flatMap((c) => c.commands)]) {
    command.exitOverride();
  }
  let error: unknown;
  try {
    await root.parseAsync(["fake", ...args], { from: "user" });
  } catch (caught) {
    error = caught;
  }
  return { calls, stdout, error, group };
}

describe("command generator", () => {
  it("names commands <group> <module> <key in kebab-case>, without internal endpoints", async () => {
    const { group } = await run(["light", "list", "--json"]);
    const catalogue = describeCommand(group) as {
      aliases: string[];
      commands: Array<{ name: string; commands?: Array<{ name: string; destructive: boolean }> }>;
    };

    expect(catalogue.aliases).toEqual(["fk"]);
    expect(catalogue.commands.map((module) => module.name)).toEqual(["light", "api"]);
    expect(catalogue.commands[0]!.commands).toEqual([
      expect.objectContaining({ name: "set-state", destructive: false }),
      expect.objectContaining({ name: "list", destructive: false }),
      expect.objectContaining({ name: "delete", destructive: true }),
    ]);
  });

  it("takes path parameters as positionals in path order", async () => {
    const { calls } = await run(["light", "set-state", "7", "main"]);

    expect(calls[0]!.params).toEqual({ id: "7", channel: "main" });
  });

  it("turns scalar body fields into typed flags, booleans with --no-", async () => {
    const on = await run([
      "light",
      "set-state",
      "7",
      "main",
      "--on",
      "--bri",
      "128",
      "--effect",
      "colorloop",
    ]);
    const off = await run(["light", "set-state", "7", "main", "--no-on"]);

    expect(on.calls[0]!.params).toEqual({
      id: "7",
      channel: "main",
      on: true,
      bri: 128,
      effect: "colorloop",
    });
    expect(off.calls[0]!.params).toEqual({ id: "7", channel: "main", on: false });
  });

  it("refuses a value outside an enum before calling", async () => {
    const { calls, error } = await run(["light", "set-state", "7", "main", "--effect", "strobe"]);

    expect(calls).toEqual([]);
    expect(error).toMatchObject({ code: "commander.invalidArgument" });
  });

  it("takes objects and arrays from --body, with flags merged on top", async () => {
    const { calls } = await run(["light", "set-state", "7", "main", "--body", "-", "--bri", "10"], {
      stdin: '{ "xy": [0.3, 0.4], "bri": 254, "on": true }',
    });

    expect(calls[0]!.params).toEqual({
      id: "7",
      channel: "main",
      xy: [0.3, 0.4],
      bri: 10,
      on: true,
    });
  });

  it("repeats a flag for a query array", async () => {
    const { calls } = await run(["light", "list", "--ids", "1", "--ids", "2"]);

    expect(calls[0]!.params).toEqual({ ids: ["1", "2"] });
  });

  it("reads the group's options from any level", async () => {
    const { calls } = await run(["-u", "http://a", "light", "-u", "http://b", "list"]);

    expect(calls[0]!.url).toBe("http://b");
  });

  it("describes the body as JSON Schema, without hidden parameters", async () => {
    const { group } = await run(["light", "list"]);
    const setStateCommand = group.commands[0]!.commands[0]!;
    const entry = describeCommand(setStateCommand) as {
      arguments: unknown[];
      options: Array<{ name: string }>;
      body: { properties: Record<string, unknown>; additionalProperties: boolean };
    };

    expect(entry.arguments).toEqual([
      { name: "id", description: "The light.", required: true, resource: "light" },
      { name: "channel", description: "The channel.", required: true },
    ]);
    expect(Object.keys(entry.body.properties)).toEqual(["on", "bri", "effect", "xy"]);
    expect(entry.body.additionalProperties).toBe(false);
    expect(entry.options.map((option) => option.name)).not.toContain("--secret-id");
  });

  it("shows an example built from the samples in --help", async () => {
    const { group } = await run(["light", "list"]);

    expect(group.commands[0]!.commands[0]!.helpInformation()).toContain("Usage:");
    let help = "";
    group.commands[0]!.commands[0]!.configureOutput({ writeOut: (text) => void (help += text) });
    group.commands[0]!.commands[0]!.outputHelp();
    expect(help).toContain("ddf-tools fake light set-state 1 main --on --bri 128");
  });

  it("refuses a generated write in read-only mode", async () => {
    const { calls, error } = await run(["light", "delete", "7"], { env: { DDF_READ_ONLY: "1" } });

    expect(calls).toEqual([]);
    expect(error).toBeInstanceOf(CliError);
    expect(error).toMatchObject({ exitCode: 2, kind: "policy" });
  });
});

describe("generator limits", () => {
  it("leaves out an endpoint that takes files, which needs a hand-written command", () => {
    const upload = defineEndpoint({
      method: "POST",
      path: "/upload",
      category: "Files",
      destructive: false,
      description: "Upload.",
      params: { file: { in: "form", schema: z.instanceof(Blob), description: "A file." } },
      response: { type: "empty" },
    });
    const group = { ...fakeGroup([]), modules: { file: { upload } } };

    const command = createGroupCommand(group, {} as never);

    expect(command.commands.map((child) => child.name())).toEqual(["api"]);
  });
});

describe("hand-written commands", () => {
  const upload = defineEndpoint({
    method: "POST",
    path: "/lights/upload",
    category: "Lights",
    destructive: false,
    description: "Upload.",
    params: { file: { in: "form", schema: z.instanceof(Blob), description: "A file." } },
    response: { type: "empty" },
  });

  function handWritten(name: string, module = "light") {
    return {
      module,
      create: () => {
        const command = new Command(name).description(`Hand-written ${name}.`);
        command.argument("<paths...>", "Files");
        command.action(() => undefined);
        return command;
      },
    };
  }

  it("replace the generated command of the same path, in place, in the tree and the catalogue", () => {
    const group = {
      ...fakeGroup([]),
      modules: { light: { setState, upload, list } },
      commands: [handWritten("list"), handWritten("upload")],
    } satisfies EndpointGroup;

    const command = createGroupCommand(group, {} as never);
    const light = command.commands.find((child) => child.name() === "light")!;

    expect(light.commands.map((child) => child.name())).toEqual(["set-state", "upload", "list"]);
    expect(light.commands.map((child) => child.description())).toEqual([
      "Change a light's state.",
      "Hand-written upload.",
      "Hand-written list.",
    ]);
    const replaced = light.commands.find((child) => child.name() === "list")!;
    expect(describeCommand(replaced)).toMatchObject({
      command: "fake light list",
      description: "Hand-written list.",
      arguments: [{ name: "paths", variadic: true }],
    });
    expect(describeCommand(replaced)).not.toHaveProperty("endpoint");
    // The group's options apply to it too.
    expect(replaced.options.map((option) => option.long)).toEqual(
      expect.arrayContaining(["--url", "--output", "--json", "--read-only"]),
    );
  });

  it("must replace an endpoint of the group", () => {
    const group = { ...fakeGroup([]), commands: [handWritten("missing")] } satisfies EndpointGroup;

    expect(() => createGroupCommand(group, {} as never)).toThrow(/fake light missing/);
  });
});
