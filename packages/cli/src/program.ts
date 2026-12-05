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
  createContext,
  guessOutputFormat,
  type CliContext,
} from "./core/context";
import { ExitCode, toFailure } from "./core/errors";
import { writeFailure } from "./core/output";
import { removedCommand, UPLOAD_REMOVED } from "./core/removed";
import { processRuntime, type CliRuntime } from "./core/runtime";
import { gatewayGroup } from "./gateway/group";
import { createGroupCommand } from "./generator/group";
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

/** The whole `ddf-tools` command tree for one run. */
export function createProgram(context: CliContext): Command {
  const program = new TypedCommand()
    .name("ddf-tools")
    .version(packageDefinition.version, "--version")
    .description("A command line tool for working with DDFs.")
    // Each level parses only its own options: the closest `--output` wins.
    .enablePositionalOptions();
  addOutputOptions(program as unknown as Command);
  addReadOnlyOption(program as unknown as Command);
  (program as unknown as Command).addOption(gatewayOption());

  const root = program as unknown as Command;
  root.addHelpText("after", EXIT_CODES_HELP);
  root.addCommand(validateCommand(context));
  root.addCommand(bundleCommand(context));
  root.addCommand(bulkCommand(context));
  root.addCommand(removedCommand("upload", UPLOAD_REMOVED("upload")), { hidden: true });
  root.addCommand(authCommand(context, [gatewayAuthTarget, storeAuthTarget]));
  root.addCommand(settingsCommand(context));
  root.addCommand(createGroupCommand(storeGroup, context));
  root.addCommand(createGroupCommand(gatewayGroup, context));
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
  const program = createProgram(context);
  const guessed = await guessOutputFormat(context, program, args);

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
    if (error instanceof CommanderError) {
      // `--help`, `--version` and `help <command>`.
      if (error.exitCode === 0) return ExitCode.success;
      // Commander already printed its message in human mode.
      if (guessed !== "json") return ExitCode.usage;
    }
    const failure = toFailure(error);
    writeFailure(runtime, context.format ?? guessed, failure);
    return failure.exitCode;
  }
}
