import { Option, type Command } from "commander";
import { configDirectory, openConfigFile, outputFormats, type ConfigFile } from "./config";
import type { OutputFormat, Settings } from "./config";
import { CliError, ExitCode, usageError } from "./errors";
import type { CliRuntime } from "./runtime";

/** What every command of one `ddf-tools` run shares. */
export interface CliContext {
  readonly runtime: CliRuntime;
  readonly config: ConfigFile;
  /** The saved settings, read once per run. */
  settings(): Promise<Settings>;
  /** The output format a failure is reported in; set once a command has resolved it. */
  format: OutputFormat | undefined;
}

export function createContext(runtime: CliRuntime): CliContext {
  const config = openConfigFile(configDirectory(runtime));
  let settings: Promise<Settings> | undefined;
  return {
    runtime,
    config,
    settings: () => (settings ??= config.read().then((saved) => saved.settings)),
    format: undefined,
  };
}

/**
 * `--output <human|json>` and `--json`. They are added to every command that
 * honours them, at every level, so they work anywhere on the command line.
 */
export function addOutputOptions(command: Command): Command {
  return command
    .addOption(
      new Option(
        "--output <format>",
        "Output format (default: DDF_OUTPUT, then settings, then human)",
      ).choices(outputFormats),
    )
    .addOption(new Option("--json", "Shortcut for --output json"));
}

/** `--read-only`: refuse anything that writes to a remote API. */
export function addReadOnlyOption(command: Command): Command {
  return command.addOption(
    new Option("--read-only", "Refuse every remote write (also DDF_READ_ONLY=1)"),
  );
}

/**
 * The value of an option given on the command line, looked up from `command`
 * up to the root: the closest level wins, so `store -s a bundle get -s b` uses `b`.
 */
export function commandLineOption<T>(command: Command, key: string): T | undefined {
  for (let current: Command | null = command; current; current = current.parent) {
    if (current.getOptionValueSource(key) === "cli") return current.getOptionValue(key) as T;
  }
  return undefined;
}

function parseFormat(value: string, source: string): OutputFormat {
  if ((outputFormats as readonly string[]).includes(value)) return value as OutputFormat;
  throw usageError(
    `Invalid output format "${value}" in ${source}.`,
    `Use one of: ${outputFormats.join(", ")}.`,
    "invalid_output",
  );
}

/** `--json` or `--output` > `DDF_OUTPUT` > `settings` > `human`. */
export async function resolveOutputFormat(
  context: CliContext,
  command: Command,
): Promise<OutputFormat> {
  const format = await (async () => {
    if (commandLineOption<boolean>(command, "json")) return "json";
    const flag = commandLineOption<OutputFormat>(command, "output");
    if (flag) return flag;
    const env = context.runtime.env.DDF_OUTPUT;
    if (env) return parseFormat(env, "DDF_OUTPUT");
    return (await context.settings()).output ?? "human";
  })();
  context.format = format;
  return format;
}

/**
 * A best guess of the output format before commander has parsed anything, for
 * `--help` and for parse errors. Commands resolve the real one.
 */
export async function guessOutputFormat(context: CliContext, args: string[]) {
  const index = args.findIndex((arg) => arg === "--output");
  if (args.includes("--json") || args.includes("--output=json") || args[index + 1] === "json") {
    return "json";
  }
  if (index >= 0 || args.some((arg) => arg.startsWith("--output="))) return "human";
  const env = context.runtime.env.DDF_OUTPUT;
  if (env === "json" || env === "human") return env;
  try {
    return (await context.settings()).output ?? "human";
  } catch {
    return "human";
  }
}

/** `--read-only` anywhere on the command line, or `DDF_READ_ONLY=1`. */
export function isReadOnly(command: Command, env: CliRuntime["env"]): boolean {
  if (commandLineOption<boolean>(command, "readOnly")) return true;
  const value = env.DDF_READ_ONLY?.trim().toLowerCase();
  return value !== undefined && value !== "" && value !== "0" && value !== "false";
}

/** Throws the read-only refusal when `--read-only` or `DDF_READ_ONLY` is set. */
export function assertWritable(command: Command, env: CliRuntime["env"], action: string) {
  if (!isReadOnly(command, env)) return;
  throw new CliError({
    exitCode: ExitCode.usage,
    kind: "policy",
    code: "read_only",
    message: `Read-only mode refuses to ${action}.`,
    hint: "Run it without --read-only and without DDF_READ_ONLY, if the human agrees.",
  });
}
