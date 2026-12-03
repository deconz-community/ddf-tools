import { Command, Option } from "commander";
import { addOutputOptions } from "./context";
import { usageError } from "./errors";

/** How to replace a removed command or option. */
export interface Replacement {
  message: string;
  hint: string;
}

/**
 * An option removed in 2.0.0: hidden from `--help` and the catalogue, and
 * failing with exit code 2 before the command does anything.
 */
export function addRemovedOption(command: Command, flags: string, replacement: Replacement) {
  const option = new Option(flags).hideHelp();
  command.addOption(option);
  command.hook("preAction", (self) => {
    if (self.getOptionValueSource(option.attributeName()) !== "cli") return;
    throw usageError(replacement.message, replacement.hint, "removed_option");
  });
  return command;
}

/**
 * A command removed in 2.0.0: hidden from `--help` and the catalogue, and
 * failing with exit code 2 whatever its arguments, `--help` included.
 */
export function removedCommand(name: string, replacement: Replacement): Command {
  const command = new Command(name)
    .argument("[args...]")
    .helpOption(false)
    .allowUnknownOption()
    .allowExcessArguments();
  // `--json` and `--output` still choose how the refusal is reported.
  addOutputOptions(command);
  command.action(() => {
    throw usageError(replacement.message, replacement.hint, "removed_command");
  });
  return command;
}

/** The replacement of `upload` and `bulk upload`. */
export const UPLOAD_REMOVED = (name: string): Replacement => ({
  message: `${name} was removed in 2.0.0.`,
  hint: "Use `ddf-tools store bundle upload <paths…>` (it takes files and directories).",
});

/** The replacement of `--store-token`. */
export const STORE_TOKEN_REMOVED: Replacement = {
  message: "--store-token was removed in 2.0.0.",
  hint: "Sign in with `ddf-tools auth login --store`, or set DDF_STORE_TOKEN (with DDF_STORE_URL) in CI.",
};
