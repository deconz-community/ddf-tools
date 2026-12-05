import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { describe, expect, it } from "vite-plus/test";
import { configDirectory } from "../src/core/config.js";
import { runCli } from "./support.js";

async function freshConfigDir() {
  // A directory that does not exist yet, inside a temporary one.
  return join(await mkdtemp(join(tmpdir(), "ddf-cli-settings-")), "ddf-tools");
}

describe("settings", () => {
  it("saves a setting in config.json under DDF_TOOLS_CONFIG_DIR, with a version", async () => {
    const dir = await freshConfigDir();
    const env = { DDF_TOOLS_CONFIG_DIR: dir };

    const set = await runCli(["settings", "set", "output", "json"], { env });
    const get = await runCli(["settings", "get", "output", "--json"], { env });
    const list = await runCli(["settings", "list", "--json"], { env });

    expect(set.code).toBe(0);
    expect(set.stdout).toBe("");
    expect(set.stderr).toBe("output set to json.\n");
    expect(JSON.parse(await readFile(join(dir, "config.json"), "utf8"))).toEqual({
      version: 1,
      settings: { output: "json" },
    });
    expect(get.json()).toEqual({ key: "output", value: "json" });
    expect(list.json()).toEqual({ output: "json" });
  });

  it.skipIf(process.platform === "win32")(
    "creates config.json with mode 0600 in a 0700 directory",
    async () => {
      const dir = await freshConfigDir();

      await runCli(["settings", "set", "output", "human"], { env: { DDF_TOOLS_CONFIG_DIR: dir } });

      expect((await stat(dir)).mode & 0o777).toBe(0o700);
      expect((await stat(join(dir, "config.json"))).mode & 0o777).toBe(0o600);
    },
  );

  it("keeps what it does not know in config.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ddf-cli-settings-"));
    await writeFile(
      join(dir, "config.json"),
      JSON.stringify({ version: 1, store: { accounts: [] }, settings: { future: 1 } }),
    );

    await runCli(["settings", "set", "output", "json"], { env: { DDF_TOOLS_CONFIG_DIR: dir } });

    expect(JSON.parse(await readFile(join(dir, "config.json"), "utf8"))).toEqual({
      version: 1,
      store: { accounts: [] },
      settings: { future: 1, output: "json" },
    });
  });

  it("reports a setting that is not set", async () => {
    const json = await runCli(["settings", "get", "output", "--json"]);
    const human = await runCli(["settings", "get", "output"]);

    expect(json.json()).toEqual({ key: "output", value: null });
    expect(human.stdout).toBe("");
    expect(human.stderr).toBe("output is not set.\n");
  });

  it("refuses to save read-only mode, whatever the spelling", async () => {
    for (const key of ["read-only", "read_only", "readOnly"]) {
      const result = await runCli(["settings", "set", key, "false", "--json"]);
      expect(result.code, key).toBe(2);
      expect(result.error().error).toMatchObject({ kind: "policy" });
      expect(result.error().error.hint).toContain("--read-only");
    }
  });

  it("refuses an unknown key or an invalid value with exit code 2", async () => {
    const key = await runCli(["settings", "set", "colour", "red", "--json"]);
    const value = await runCli(["settings", "set", "output", "xml", "--json"]);

    expect(key.code).toBe(2);
    expect(key.error().error).toMatchObject({ kind: "usage", code: "unknown_setting" });
    expect(value.code).toBe(2);
    expect(value.error().error).toMatchObject({ kind: "usage", code: "invalid_setting" });
  });

  it("exits 1 with a hint when config.json is broken", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ddf-cli-settings-"));
    await writeFile(join(dir, "config.json"), "{ nope");

    const result = await runCli(["settings", "list", "--json"], {
      env: { DDF_TOOLS_CONFIG_DIR: dir },
    });

    expect(result.code).toBe(1);
    expect(result.error().error).toMatchObject({ kind: "config", code: "invalid_config" });
    expect(result.error().error.hint).toContain(join(dir, "config.json"));
  });

  it("stays available in read-only mode", async () => {
    const result = await runCli(["settings", "set", "output", "json", "--read-only"], {
      env: { DDF_READ_ONLY: "1" },
    });

    expect(result.code).toBe(0);
  });
});

describe("config directory", () => {
  const runtime = (platform: NodeJS.Platform, env: Record<string, string> = {}) => ({
    platform,
    env,
    homedir: "/home/me",
  });

  it("follows DDF_TOOLS_CONFIG_DIR, then XDG_CONFIG_HOME or %APPDATA%", () => {
    expect(configDirectory(runtime("linux", { DDF_TOOLS_CONFIG_DIR: "/custom" }))).toBe("/custom");
    expect(configDirectory(runtime("linux", { XDG_CONFIG_HOME: "/xdg" }))).toBe(
      join("/xdg", "ddf-tools"),
    );
    expect(configDirectory(runtime("darwin"))).toBe(join("/home/me", ".config", "ddf-tools"));
    expect(configDirectory(runtime("win32", { APPDATA: "C:\\AppData" }))).toBe(
      join("C:\\AppData", "ddf-tools"),
    );
  });
});
