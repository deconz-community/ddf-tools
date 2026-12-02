import { createRequire } from "node:module";
import { Command as TypedCommand } from "@commander-js/extra-typings";
import { CommanderError, type Command } from "commander";
import { authCommand } from "./auth/command";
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
import { processRuntime, type CliRuntime } from "./core/runtime";
import { createGroupCommand } from "./generator/group";
import { settingsCommand } from "./settings";
import { storeGroup } from "./store/group";
import { registerUploadCommands } from "./upload";
import { validateCommand } from "./validate";

const packageDefinition = createRequire(import.meta.url)("../package.json") as { version: string };

function walk(command: Command, visit: (command: Command) => void) {
  visit(command);
  for (const child of command.commands) walk(child, visit);
}

/** The whole `ddf-tools` command tree for one run. */
export function createProgram(context: CliContext): Command {
  const { runtime } = context;
  const program = new TypedCommand()
    .name("ddf-tools")
    .version(packageDefinition.version, "--version")
    .description("A command line tool for working with DDFs.")
    // Each level parses only its own options, so `--output <human|json>` here
    // does not take `bundle -o, --output <path>`.
    .enablePositionalOptions();
  addOutputOptions(program as unknown as Command);
  addReadOnlyOption(program as unknown as Command);

  const dependencies = { fetch: runtime.fetch, env: runtime.env, config: context.config };
  const root = program as unknown as Command;
  root.addCommand(validateCommand(context));
  root.addCommand(bundleCommand(context));
  root.addCommand(bulkCommand(context));
  registerUploadCommands(program, {
    ...dependencies,
    out: (message) => void runtime.stdout.write(`${message}\n`),
    error: (message) => void runtime.stderr.write(`${message}\n`),
  });
  root.addCommand(authCommand(context, [storeAuthTarget]));
  root.addCommand(settingsCommand(context));
  root.addCommand(createGroupCommand(storeGroup, context));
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
