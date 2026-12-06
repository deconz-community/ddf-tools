import { createRequire } from "node:module";
import { Command as TypedCommand } from "@commander-js/extra-typings";
import { CommanderError, type Command } from "commander";
import { authCommand } from "./auth/command";
import { gatewayAuthTarget } from "./auth/gateway";
import { gatewayOption } from "./gateway/target";
import { storeAuthTarget } from "./auth/store";
import { bulkCommand } from "./bulk";
import { bundleCommand } from "./bundle";
import { describeCommand } from "./core/catalogue";
import {
  addOutputOptions,
  addReadOnlyOption,
  addVerboseOption,
  commandLineOption,
  createContext,
  guessOutputFormat,
  isDry,
  type CliContext,
} from "./core/context";
import { ExitCode, toFailure } from "./core/errors";
import { writeFailure } from "./core/output";
import { removedCommand, UPLOAD_REMOVED } from "./core/removed";
import { processRuntime, type CliRuntime } from "./core/runtime";
import { gatewayGroup } from "./gateway/group";
import { createGroupCommand, createGroupPlaceholder, type EndpointGroup } from "./generator/group";
import { settingsCommand } from "./settings";
import { storeGroup } from "./store/group";
import { validateCommand } from "./validate";

const packageDefinition = createRequire(import.meta.url)("../package.json") as { version: string };

function walk(command: Command, visit: (command: Command) => void) {
  visit(command);
  for (const child of command.commands) walk(child, visit);
}

/** The exit codes of every command, as `ddf-tools --help` lists them (see `ExitCode`). */
const EXIT_CODES_HELP = `
Exit codes:
  0  Success
  1  Generic failure
  2  Usage: bad flags, validation, read-only
  3  Authentication
  4  Not found
  5  Network or timeout
  6  Partial success
  7  watch --until: the condition was not met before --timeout or --count`;

const GROUPS = [storeGroup, gatewayGroup];

/** Whether `args` may run a command of `group`: one of them names it (`store`, `gw`). */
function namesGroup(group: EndpointGroup, args: string[]) {
  const end = args.indexOf("--");
  const names = [group.name, ...(group.aliases ?? [])];
  return (end < 0 ? args : args.slice(0, end)).some((arg) => names.includes(arg));
}

/**
 * The `ddf-tools` command for `group`. Generating a group's hundred commands
 * is the slowest part of startup: when `args` is given and does not name the
 * group, only its name and description are built, which is all the root help
 * shows.
 */
function groupCommand(group: EndpointGroup, context: CliContext, args?: string[]): Command {
  return !args || namesGroup(group, args)
    ? createGroupCommand(group, context)
    : createGroupPlaceholder(group);
}

/**
 * The `ddf-tools` command tree for one run. Given the run's `args`, the
 * command groups they do not name are left empty (see `groupCommand`).
 */
export function createProgram(context: CliContext, args?: string[]): Command {
  const program = new TypedCommand()
    .name("ddf-tools")
    .version(packageDefinition.version, "--version")
    .description("A command line tool for working with DDFs.")
    // Each level parses only its own options: the closest `--output` wins.
    .enablePositionalOptions();
  addOutputOptions(program as unknown as Command);
  addReadOnlyOption(program as unknown as Command);
  addVerboseOption(program as unknown as Command);
  (program as unknown as Command).addOption(gatewayOption());
  // `--dry` and `--show-secrets` are given at any level of the command line.
  (program as unknown as Command).hook("preAction", async (_root, action) => {
    context.dry.enabled = isDry(action);
    context.redactor.show = commandLineOption<boolean>(action, "showSecrets") === true;
    await context.redactor.load();
  });

  const root = program as unknown as Command;
  root.addHelpText("after", EXIT_CODES_HELP);
  root.addCommand(validateCommand(context));
  root.addCommand(bundleCommand(context));
  root.addCommand(bulkCommand(context));
  root.addCommand(removedCommand("upload", UPLOAD_REMOVED("upload")), { hidden: true });
  root.addCommand(authCommand(context, [gatewayAuthTarget, storeAuthTarget]));
  root.addCommand(settingsCommand(context));
  for (const group of GROUPS) root.addCommand(groupCommand(group, context, args));
  return root;
}

/**
 * Runs `ddf-tools` with `argv` (`process.argv` form) and resolves to the exit
 * code. Nothing is read from or written to the real process: everything goes
 * through `runtime`.
 */
export async function runCli(argv: string[], runtime: CliRuntime = processRuntime()) {
  const context = createContext(runtime);
  const args = argv.slice(2);
  let program = createProgram(context, args);
  const guessed = await guessOutputFormat(context, program, args);
  // The JSON catalogue describes every command: it needs the whole tree.
  if (guessed === "json" && !GROUPS.every((group) => namesGroup(group, args))) {
    program = createProgram(context);
  }

  walk(program, (command) => {
    command.exitOverride();
    command.configureOutput({
      writeOut: (text) => void runtime.stdout.write(text),
      writeErr: (text) => void runtime.stderr.write(text),
      // In JSON, the parse error is reported once, as JSON, below.
      outputError: (text, write) => {
        if (guessed !== "json") write(text);
      },
    });
    if (guessed === "json") {
      // The catalogue replaces the whole help, extra help text included. A
      // missing subcommand is reported as an error instead.
      command.outputHelp = ((context?: { error?: boolean }) => {
        if (!context?.error) {
          runtime.stdout.write(`${JSON.stringify(describeCommand(command), null, 2)}\n`);
        }
      }) as Command["outputHelp"];
    }
  });

  try {
    await program.parseAsync(argv, { from: "node" });
    return ExitCode.success;
  } catch (error) {
    // The dry run printed what it stopped on: that is its success.
    if (context.dry.stopped) return ExitCode.success;
    if (error instanceof CommanderError) {
      // `--help`, `--version` and `help <command>`.
      if (error.exitCode === 0) return ExitCode.success;
      // Commander already printed its message in human mode.
      if (guessed !== "json") return ExitCode.usage;
    }
    const failure = toFailure(error);
    // Through the context's runtime, which redacts the secrets of the message.
    // A failure before the command ran (`preAction`) still honours `--show-secrets`.
    const end = args.indexOf("--");
    if ((end < 0 ? args : args.slice(0, end)).includes("--show-secrets")) {
      context.redactor.show = true;
    }
    await context.redactor.load();
    writeFailure(context.runtime, context.format ?? guessed, failure);
    return failure.exitCode;
  }
}
