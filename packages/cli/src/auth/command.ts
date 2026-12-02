import { Command, Option } from "commander";
import { annotateCommand } from "../core/catalogue";
import type { OutputFormat } from "../core/config";
import {
  addOutputOptions,
  addReadOnlyOption,
  assertWritable,
  commandLineOption,
  resolveOutputFormat,
  type CliContext,
} from "../core/context";
import { rethrowWithHints, usageError, type ErrorHints } from "../core/errors";

export type AuthVerb = "login" | "list" | "status" | "switch" | "logout" | "token";

/** What one `auth <verb>` run hands its target. */
export interface AuthCall {
  context: CliContext;
  command: Command;
  format: OutputFormat;
  /** An option given on the command line. */
  option: <T>(key: string) => T | undefined;
}

/**
 * One kind of credentials `auth` manages, selected by its flag: store accounts
 * (`--store`) now, gateway profiles with #185, which will be the target used
 * when no flag is given.
 */
export interface AuthTarget {
  /** The flag without dashes (`store` for `--store`). */
  flag: string;
  /** Help of the flag. */
  description: string;
  /** Options a verb takes for this target. Shared names are declared once. */
  options?: Partial<Record<AuthVerb, () => Option[]>>;
  verbs: Record<AuthVerb, (call: AuthCall) => Promise<void>>;
  hints?: ErrorHints;
}

const VERBS: Record<AuthVerb, { description: string; writes?: string }> = {
  login: { description: "Sign in and save the credentials.", writes: "sign in" },
  list: { description: "List the saved credentials, without any network call." },
  status: { description: "Check the saved credentials online." },
  switch: { description: "Change the default account." },
  logout: { description: "Remove saved credentials.", writes: "sign out" },
  token: { description: "Print the secret on stdout." },
};

function verbCommand(context: CliContext, verb: AuthVerb, targets: AuthTarget[]): Command {
  const { description, writes } = VERBS[verb];
  const command = addReadOnlyOption(addOutputOptions(new Command(verb).description(description)));
  const declared = new Set<string>();
  for (const target of targets) {
    command.addOption(new Option(`--${target.flag}`, target.description));
    for (const option of target.options?.[verb]?.() ?? []) {
      if (declared.has(option.long!)) continue;
      declared.add(option.long!);
      command.addOption(option);
    }
  }
  annotateCommand(command, { destructive: false });

  command.action(async (_options, self: Command) => {
    const format = await resolveOutputFormat(context, self);
    // Read-only mode refuses login and logout whatever the target.
    if (writes) assertWritable(self, context.runtime.env, writes);
    const target = targets.find((candidate) => self.getOptionValue(candidate.flag) === true);
    if (!target) {
      throw usageError(
        "Gateway profiles are not available yet.",
        `Add ${targets.map(({ flag }) => `--${flag}`).join(" or ")} to manage those credentials.`,
        "target_required",
      );
    }
    await rethrowWithHints(target.hints, () =>
      target.verbs[verb]({
        context,
        command: self,
        format,
        option: (key) => commandLineOption(self, key),
      }),
    );
  });
  return command;
}

/** `ddf-tools auth login|list|status|switch|logout|token`. */
export function authCommand(context: CliContext, targets: AuthTarget[]): Command {
  const auth = addReadOnlyOption(
    addOutputOptions(
      new Command("auth").description(
        `Manage saved credentials (${targets.map(({ flag }) => `--${flag}`).join(", ")}), in ${context.config.path}.`,
      ),
    ),
  );
  for (const verb of Object.keys(VERBS) as AuthVerb[]) {
    auth.addCommand(verbCommand(context, verb, targets));
  }
  return auth;
}
