import { describe, expect, it } from "vite-plus/test";
import { runCli } from "./support.js";

interface Entry {
  name: string;
  command: string;
  description: string;
  aliases?: string[];
  destructive?: boolean;
  commands?: Entry[];
  arguments?: Array<Record<string, unknown>>;
  options?: Array<Record<string, unknown>>;
  body?: unknown;
}

async function catalogue(args: string[]) {
  const result = await runCli([...args, "--help", "--json"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toBe("");
  return result.json() as Entry;
}

const names = (entry: Entry) => entry.commands?.map((child) => child.name);

describe("--help --json", () => {
  it("lists the store modules and commands with description and destructive", async () => {
    const store = await catalogue(["store"]);

    expect(store.aliases).toBeUndefined();
    expect(names(store)).toEqual(["account", "bundle", "health", "user", "uuid", "api"]);
    expect(store.commands?.[1]).toEqual({
      name: "bundle",
      command: "ddf-tools store bundle",
      description: "Bundles",
      commands: [
        expect.objectContaining({
          name: "search",
          description: expect.any(String),
          destructive: false,
        }),
        expect.objectContaining({ name: "get", destructive: false }),
        expect.objectContaining({ name: "versions", destructive: false }),
        expect.objectContaining({ name: "download", destructive: false }),
        expect.objectContaining({
          name: "upload",
          description: expect.stringContaining(".ddb"),
          destructive: false,
        }),
        expect.objectContaining({ name: "sign", destructive: false }),
        expect.objectContaining({ name: "deprecate", destructive: true }),
      ],
    });
  });

  it("gives a command's positionals, flags and body", async () => {
    const get = await catalogue(["store", "bundle", "get"]);
    const search = await catalogue(["store", "bundle", "search"]);

    expect(get).toMatchObject({
      command: "ddf-tools store bundle get",
      destructive: false,
      endpoint: { method: "GET", path: "/v1/bundles/:id" },
      arguments: [{ name: "id", required: true, resource: "bundle" }],
      body: null,
    });
    expect(search.options).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "--limit", type: "number" }),
        expect.objectContaining({ name: "--show-deprecated", type: "boolean" }),
        expect.objectContaining({ name: "--store-url", short: "-s" }),
        expect.objectContaining({ name: "--output", choices: ["human", "json"] }),
      ]),
    );
  });

  it("works at the top level and for hand-written commands", async () => {
    const root = await catalogue([]);
    const settings = await catalogue(["settings", "set"]);

    expect(names(root)).toEqual(
      expect.arrayContaining(["validate", "bundle", "bulk", "settings", "store"]),
    );
    expect(settings).toMatchObject({
      command: "ddf-tools settings set",
      arguments: [{ name: "key" }, { name: "value" }],
    });
  });

  it("follows DDF_OUTPUT too", async () => {
    const result = await runCli(["store", "--help"], { env: { DDF_OUTPUT: "json" } });

    expect((result.json() as Entry).command).toBe("ddf-tools store");
  });

  it("keeps the store catalogue stable (update the snapshot on purpose only)", async () => {
    const result = await runCli(["store", "--help", "--json"]);

    await expect(result.stdout).toMatchFileSnapshot("__snapshots__/store-help.json");
  });

  it("keeps the gateway catalogue stable (update the snapshot on purpose only)", async () => {
    const result = await runCli(["gateway", "--help", "--json"]);

    await expect(result.stdout).toMatchFileSnapshot("__snapshots__/gateway-help.json");
  });

  it("keeps the bundle and bulk catalogues stable (update the snapshots on purpose only)", async () => {
    const bundle = await runCli(["bundle", "--help", "--json"]);
    const bulk = await runCli(["bulk", "uuid", "--help", "--json"]);

    await expect(bundle.stdout).toMatchFileSnapshot("__snapshots__/bundle-help.json");
    await expect(bulk.stdout).toMatchFileSnapshot("__snapshots__/bulk-uuid-help.json");
  });
});

describe("a group without its subcommand", () => {
  it("exits 2 with an error, not the catalogue, in JSON", async () => {
    const result = await runCli(["store", "bundle", "--json"]);

    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.error().error).toMatchObject({ kind: "usage", code: "missing_subcommand" });
  });
});

describe("--help and the output format", () => {
  it("follows the closest --output, like the commands do", async () => {
    const json = await runCli([
      "store",
      "--output",
      "human",
      "health",
      "get",
      "--output",
      "json",
      "--help",
    ]);
    const human = await runCli(["--json", "store", "health", "get", "--output", "human", "--help"]);

    expect(JSON.parse(json.stdout)).toMatchObject({ command: "ddf-tools store health get" });
    expect(human.stdout).toContain("Usage:");
  });

  it("follows bundle --output, which is the output format like everywhere", async () => {
    const result = await runCli(["bundle", "--output", "json", "--help"]);

    expect(JSON.parse(result.stdout)).toMatchObject({ command: "ddf-tools bundle" });
  });
});
