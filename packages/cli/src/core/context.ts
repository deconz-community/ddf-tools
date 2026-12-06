import { Option, type Command } from "commander";
import { configDirectory, openConfigFile, outputFormats, type ConfigFile } from "./config";
import { addDryOption, createDryRun, type DryRun } from "./dry";
import { addShowSecretsOption, createRedactor, redactingRuntime, type Redactor } from "./redact";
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
  /** `--dry`: `runtime` and `config` print what they would send or write, then stop the run. */
  readonly dry: DryRun;
  /** Redacts the run's secrets from stderr and from the `--dry` output. */
  readonly redactor: Redactor;
}

export function createContext(base: CliRuntime): CliContext {
  let settings: Promise<Settings> | undefined;
  const baseConfig = openConfigFile(configDirectory(base));
  const redactor = createRedactor(base, baseConfig);
  const { dry, runtime, config } = createDryRun(
    redactingRuntime(base, redactor),
    baseConfig,
    redactor,
    () => context.format,
  );
  const context: CliContext = {
    runtime,
    config,
    settings: () => (settings ??= config.read().then((saved) => saved.settings)),
    format: undefined,
    dry,
    redactor,
  };
  return context;
}

/**
 * `--output <human|json>` and `--json`. They are added to every command that
 * honours them, at every level, so they work anywhere on the command line.
 */
export function addOutputOptions(command: Command): Command {
  const output = new Option(
    "--output <format>",
    "Output format (default: DDF_OUTPUT, then settings, then human)",
  ).choices(outputFormats);
  return command.addOption(output).addOption(new Option("--json", "Shortcut for --output json"));
}

/**
 * `--read-only`: refuse anything that writes to a remote API. Comes with
 * `--dry`, which sends nothing at all, and `--show-secrets`.
 */
export function addReadOnlyOption(command: Command): Command {
  return addShowSecretsOption(
    addDryOption(
      command.addOption(
        new Option("--read-only", "Refuse every remote write (also DDF_READ_ONLY=1)"),
      ),
    ),
  );
}

/** `--verbose`: print the details of warnings, such as the differences of a response with its schema. */
export function addVerboseOption(command: Command): Command {
  return command.addOption(
    new Option("--verbose", "Print the details of warnings (also DDF_VERBOSE=1)"),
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

/** The format given at one level: `--json` wins over `--output`. */
function levelFormat(json: unknown, output: unknown): OutputFormat | undefined {
  if (json === true) return "json";
  return (outputFormats as readonly unknown[]).includes(output)
    ? (output as OutputFormat)
    : undefined;
}

async function defaultFormat(context: CliContext): Promise<OutputFormat> {
  const env = context.runtime.env.DDF_OUTPUT;
  if (env) return parseFormat(env, "DDF_OUTPUT");
  return (await context.settings()).output ?? "human";
}

/**
 * `--json` or `--output` (the closest level wins, `--json` first) > `DDF_OUTPUT`
 * > `settings` > `human`.
 */
export async function resolveOutputFormat(
  context: CliContext,
  command: Command,
): Promise<OutputFormat> {
  let flag: OutputFormat | undefined;
  for (let current: Command | null = command; current && !flag; current = current.parent) {
    const level = current;
    const given = (key: string) =>
      level.getOptionValueSource(key) === "cli" ? level.getOptionValue(key) : undefined;
    flag = levelFormat(given("json"), given("output"));
  }
  const format = flag ?? (await defaultFormat(context));
  context.format = format;
  return format;
}

/**
 * The output format before commander has parsed anything, for `--help` and
 * parse errors: `args` are walked down `program` with the same rules as
 * {@link resolveOutputFormat}.
 */
export async function guessOutputFormat(context: CliContext, program: Command, args: string[]) {
  let current = program;
  let found: OutputFormat | undefined;
  let json: unknown;
  let output: unknown;
  const closeLevel = () => {
    found = levelFormat(json, output) ?? found;
    json = output = undefined;
  };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "--") break;
    if (arg.startsWith("-") && arg !== "-") {
      const equals = arg.indexOf("=");
      const name = equals > 0 ? arg.slice(0, equals) : arg;
      const option = current.options.find((o) => o.long === name || o.short === name);
      if (!option) continue;
      let value: string | undefined = equals > 0 ? arg.slice(equals + 1) : undefined;
      const next = args[index + 1];
      if (value === undefined && (option.required || (option.optional && !next?.startsWith("-")))) {
        value = next;
        index++;
      }
      if (option.attributeName() === "json") json = true;
      else if (option.attributeName() === "output") output = value;
      continue;
    }
    const child = current.commands.find((c) => c.name() === arg || c.aliases().includes(arg));
    if (child) {
      closeLevel();
      current = child;
    }
  }
  closeLevel();
  if (found) return found;
  try {
    return await defaultFormat(context);
  } catch {
    return "human";
  }
}

/** An environment flag such as `DDF_READ_ONLY`: set, and neither empty, `0` nor `false`. */
function envFlag(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return (
    normalized !== undefined && normalized !== "" && normalized !== "0" && normalized !== "false"
  );
}

/** `--read-only` anywhere on the command line, or `DDF_READ_ONLY=1`. */
export function isReadOnly(command: Command, env: CliRuntime["env"]): boolean {
  return commandLineOption<boolean>(command, "readOnly") === true || envFlag(env.DDF_READ_ONLY);
}

/** `--verbose` anywhere on the command line, or `DDF_VERBOSE=1`. */
export function isVerbose(command: Command, env: CliRuntime["env"]): boolean {
  return commandLineOption<boolean>(command, "verbose") === true || envFlag(env.DDF_VERBOSE);
}

/** `--dry` anywhere on the command line. */
export function isDry(command: Command): boolean {
  return commandLineOption<boolean>(command, "dry") === true;
}

/**
 * Throws the read-only refusal when `--read-only` or `DDF_READ_ONLY` is set.
 * A dry run writes nothing, so read-only mode lets it through.
 */
export function assertWritable(command: Command, env: CliRuntime["env"], action: string) {
  if (!isReadOnly(command, env) || isDry(command)) return;
  throw new CliError({
    exitCode: ExitCode.usage,
    kind: "policy",
    code: "read_only",
    message: `Read-only mode refuses to ${action}.`,
    hint: "Run it without --read-only and without DDF_READ_ONLY, if the human agrees.",
  });
}
