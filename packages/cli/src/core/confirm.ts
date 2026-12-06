import { Option, type Command } from "commander";
import { commandLineOption, isDry } from "./context";
import { usageError } from "./errors";
import { canPrompt, type CliRuntime } from "./runtime";

/** `--yes`: confirm a destructive command without being asked. */
export function addYesOption(command: Command): Command {
  return command.addOption(
    new Option(
      "--yes",
      "Confirm a destructive action without being asked (required without a terminal)",
    ),
  );
}

/**
 * Asks the human before a destructive action. `--yes` skips the question;
 * without a terminal, `--yes` is required. A refusal fails with code 2.
 * A dry run destroys nothing, so it is not asked.
 */
export async function confirmDestructive(runtime: CliRuntime, command: Command, action: string) {
  if (commandLineOption<boolean>(command, "yes") || isDry(command)) return;
  if (!canPrompt(runtime)) {
    throw usageError(
      `${action} cannot be undone and needs confirmation.`,
      "Pass --yes to confirm, if the human agrees.",
      "confirmation_required",
    );
  }
  const answer = await runtime.prompt(`${action} cannot be undone. Continue? [y/N] `);
  if (!/^y(es)?$/i.test(answer.trim())) {
    throw usageError(`${action} was not confirmed.`, undefined, "confirmation_declined");
  }
}
