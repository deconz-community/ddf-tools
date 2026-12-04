import type { Command, Option } from "commander";

/** What a command adds to the catalogue beyond what commander knows. */
export interface CommandAnnotation {
  destructive: boolean;
  /** The endpoint a generated command calls. */
  endpoint?: { method: string; path: string };
  /** Extra details per positional argument, by name. */
  arguments?: Record<string, { resource?: string }>;
  /** The JSON Schema `--body` accepts, computed when the catalogue is printed. */
  body?: () => unknown;
}

export type OptionType = "string" | "number" | "boolean" | "json";

const commands = new WeakMap<Command, CommandAnnotation>();
const options = new WeakMap<Option, { type: OptionType; repeatable?: boolean }>();

export function annotateCommand(command: Command, annotation: CommandAnnotation) {
  commands.set(command, annotation);
}

export function annotateOption(
  option: Option,
  annotation: { type: OptionType; repeatable?: boolean },
) {
  options.set(option, annotation);
}

function commandPath(command: Command): string {
  const names: string[] = [];
  for (let current: Command | null = command; current; current = current.parent) {
    names.unshift(current.name());
  }
  return names.join(" ");
}

function visibleCommands(command: Command): Command[] {
  return command.commands.filter((child) => !(child as unknown as { _hidden: boolean })._hidden);
}

function describeOption(option: Option) {
  const annotation = options.get(option);
  const takesValue = option.required || option.optional;
  return {
    flags: option.flags,
    name: option.long ?? option.short,
    ...(option.short && option.long ? { short: option.short } : {}),
    description: option.description,
    type: annotation?.type ?? (takesValue ? "string" : "boolean"),
    ...(option.argChoices ? { choices: option.argChoices } : {}),
    ...(option.mandatory ? { required: true } : {}),
    ...(annotation?.repeatable || option.variadic ? { repeatable: true } : {}),
    ...(option.defaultValue !== undefined ? { default: option.defaultValue } : {}),
  };
}

function summary(command: Command): Record<string, unknown> {
  const children = visibleCommands(command);
  return {
    name: command.name(),
    command: commandPath(command),
    ...(command.aliases().length > 0 ? { aliases: command.aliases() } : {}),
    description: command.description(),
    ...(children.length > 0
      ? { commands: children.map(summary) }
      : { destructive: commands.get(command)?.destructive ?? false }),
  };
}

/**
 * The catalogue entry of a command, printed by `--help --json`. A group lists
 * its subcommands with their `description` and `destructive`; a leaf command
 * gives its positionals, options and the JSON Schema of `--body`.
 */
export function describeCommand(command: Command): Record<string, unknown> {
  const children = visibleCommands(command);
  const annotation = commands.get(command);
  const visibleOptions = command.options.filter((option) => !option.hidden).map(describeOption);
  if (children.length > 0) {
    return { ...summary(command), options: visibleOptions };
  }
  return {
    name: command.name(),
    command: commandPath(command),
    ...(command.aliases().length > 0 ? { aliases: command.aliases() } : {}),
    description: command.description(),
    destructive: annotation?.destructive ?? false,
    ...(annotation?.endpoint ? { endpoint: annotation.endpoint } : {}),
    arguments: command.registeredArguments.map((argument) => ({
      name: argument.name(),
      description: argument.description,
      required: argument.required,
      ...(argument.variadic ? { variadic: true } : {}),
      ...annotation?.arguments?.[argument.name()],
    })),
    options: visibleOptions,
    body: annotation?.body?.() ?? null,
  };
}
