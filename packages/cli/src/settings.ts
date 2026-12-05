import { Command } from "commander";
import { annotateCommand } from "./core/catalogue";
import { settingsSchema } from "./core/config";
import {
  addOutputOptions,
  addReadOnlyOption,
  resolveOutputFormat,
  type CliContext,
} from "./core/context";
import { CliError, ExitCode, usageError } from "./core/errors";
import { writeNotice, writeResult } from "./core/output";

type SettingKey = keyof typeof settingsSchema.shape;

const KEYS = Object.keys(settingsSchema.shape) as SettingKey[];

function checkKey(key: string): SettingKey {
  if (key.replace(/[-_]/g, "").toLowerCase() === "readonly") {
    throw new CliError({
      exitCode: ExitCode.usage,
      kind: "policy",
      code: "read_only_not_a_setting",
      message: "Read-only mode cannot be saved in settings.",
      hint: "Pass --read-only or set DDF_READ_ONLY=1 for each run.",
    });
  }
  if (!(KEYS as string[]).includes(key)) {
    throw usageError(
      `Unknown setting "${key}".`,
      `Settings: ${KEYS.join(", ")}.`,
      "unknown_setting",
    );
  }
  return key as SettingKey;
}

function subcommand(name: string, description: string) {
  const command = addReadOnlyOption(addOutputOptions(new Command(name).description(description)));
  annotateCommand(command, { destructive: false });
  return command;
}

/** `ddf-tools settings get|set|list`, saved in `config.json`. */
export function settingsCommand(context: CliContext): Command {
  const settings = addReadOnlyOption(
    addOutputOptions(
      new Command("settings").description(
        `Read and change the saved settings (${context.config.path}).`,
      ),
    ),
  );
  const { runtime } = context;

  settings.addCommand(
    subcommand("list", "Print every saved setting.").action(async (_options, self: Command) => {
      const format = await resolveOutputFormat(context, self);
      const { settings: saved } = await context.config.read();
      writeResult(runtime, format, saved);
    }),
  );

  settings.addCommand(
    subcommand("get", "Print one saved setting.")
      .argument("<key>", `The setting: ${KEYS.join(", ")}`)
      .action(async (key: string, _options, self: Command) => {
        const format = await resolveOutputFormat(context, self);
        const name = checkKey(key);
        const value = (await context.config.read()).settings[name] ?? null;
        if (format === "json") writeResult(runtime, format, { key: name, value });
        else if (value === null) writeNotice(runtime, `${name} is not set.`);
        else writeResult(runtime, format, value);
      }),
  );

  settings.addCommand(
    subcommand("set", "Save a setting.")
      .argument("<key>", `The setting: ${KEYS.join(", ")}`)
      .argument("<value>", "The new value")
      .action(async (key: string, value: string, _options, self: Command) => {
        const format = await resolveOutputFormat(context, self);
        const name = checkKey(key);
        const parsed = settingsSchema.shape[name].safeParse(value);
        if (!parsed.success) {
          throw usageError(
            `Invalid value "${value}" for ${name}.`,
            `Expected ${settingsSchema.shape[name].unwrap().options.join(" or ")}.`,
            "invalid_setting",
          );
        }
        await context.config.update((config) => ({
          ...config,
          settings: { ...config.settings, [name]: parsed.data },
        }));
        if (format === "json") writeResult(runtime, format, { key: name, value: parsed.data });
        else writeNotice(runtime, `${name} set to ${parsed.data}.`);
      }),
  );
  return settings;
}
