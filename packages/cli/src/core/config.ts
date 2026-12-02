import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { CliError, ExitCode } from "./errors";
import type { CliRuntime } from "./runtime";

export const CONFIG_VERSION = 1;

export const outputFormats = ["human", "json"] as const;
export type OutputFormat = (typeof outputFormats)[number];

/** The settings `settings set` accepts. `read-only` is deliberately not one of them. */
export const settingsSchema = z.looseObject({
  output: z.enum(outputFormats).optional(),
});
export type Settings = z.infer<typeof settingsSchema>;

/**
 * `config.json`. Unknown top-level keys are kept, so an older CLI does not
 * drop what a newer one wrote.
 */
const configSchema = z.looseObject({
  version: z.number().int(),
  settings: settingsSchema.default({}),
});
export type Config = z.infer<typeof configSchema>;

/**
 * Where `config.json` lives: `DDF_TOOLS_CONFIG_DIR`, else `%APPDATA%\ddf-tools`
 * on Windows, else `$XDG_CONFIG_HOME/ddf-tools`, else `~/.config/ddf-tools`.
 */
export function configDirectory(runtime: Pick<CliRuntime, "env" | "platform" | "homedir">) {
  const { env } = runtime;
  if (env.DDF_TOOLS_CONFIG_DIR) return env.DDF_TOOLS_CONFIG_DIR;
  if (runtime.platform === "win32") {
    return path.join(env.APPDATA || path.join(runtime.homedir, "AppData", "Roaming"), "ddf-tools");
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(runtime.homedir, ".config"), "ddf-tools");
}

/** Reads and writes `config.json` in one directory. */
export interface ConfigFile {
  readonly path: string;
  /** The saved config, or an empty one when the file does not exist yet. */
  read(): Promise<Config>;
  /** Applies `change` to the saved config and writes it back (0600, in a 0700 directory). */
  update(change: (config: Config) => Config): Promise<Config>;
}

function configError(message: string, file: string, cause?: unknown) {
  const detail = cause instanceof Error ? `: ${cause.message}` : "";
  return new CliError({
    exitCode: ExitCode.failure,
    kind: "config",
    code: "invalid_config",
    message: `${message} ${file}${detail}`,
    hint: `Fix or delete ${file}.`,
  });
}

export function openConfigFile(directory: string): ConfigFile {
  const file = path.join(directory, "config.json");

  async function read(): Promise<Config> {
    let text: string;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { version: CONFIG_VERSION, settings: {} };
      }
      throw configError("Cannot read", file, error);
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (error) {
      throw configError("Invalid JSON in", file, error);
    }
    const parsed = configSchema.safeParse(data);
    if (!parsed.success) throw configError("Invalid config in", file);
    return parsed.data;
  }

  return {
    path: file,
    read,
    async update(change) {
      const next = { ...change(await read()), version: CONFIG_VERSION };
      try {
        await fs.mkdir(directory, { recursive: true, mode: 0o700 });
        await fs.writeFile(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
        // `mode` only applies when the file is created.
        await fs.chmod(file, 0o600);
      } catch (error) {
        throw configError("Cannot write", file, error);
      }
      return next;
    },
  };
}
