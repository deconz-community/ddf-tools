import fs from "node:fs/promises";
import {
  ApiError,
  isEndpoint,
  type EndpointDefinition,
  type HttpMethod,
} from "@deconz-community/api-client/store";
import { Command, Option } from "commander";
import { z } from "zod";
import { annotateCommand, annotateOption } from "../core/catalogue";
import type { ConfigFile } from "../core/config";
import { addYesOption, confirmDestructive } from "../core/confirm";
import {
  addOutputOptions,
  addReadOnlyOption,
  addVerboseOption,
  assertWritable,
  commandLineOption,
  isVerbose,
  resolveOutputFormat,
  type CliContext,
} from "../core/context";
import { rethrowWithHints, usageError, type ErrorHints } from "../core/errors";
import { writeResult, writeWarning } from "../core/output";
import { readAll, readStdinSecret, type CliRuntime } from "../core/runtime";
import { assertBinaryDestination, saveDownload } from "./download";
import { moduleWatchCommand, type WatchedModule } from "./module-watch";
import type { WatchMessage } from "./watch";
import {
  coerce,
  collectParams,
  kebabCase,
  parseBody,
  planParameters,
  type FlagPlan,
  type ParameterPlan,
} from "./parameters";
import {
  assertNoSecretArgument,
  maskSecrets,
  mayReturnSecrets,
  secretFieldsOf,
  stdinFlag,
} from "./secrets";
import { isRecord } from "../core/record";

/** The client of one command run. */
export interface GroupClient {
  /** Calls an endpoint with validated parameters. `raw` asks for the response as received. */
  request(
    endpoint: EndpointDefinition,
    params: Record<string, unknown>,
    options: { raw: boolean },
  ): Promise<unknown>;
  /** Turns a raw `api` path into the endpoint path the client expects. Defaults to as-is. */
  rawPath?(path: string): string;
  /**
   * The value to send for a path parameter that designates a `resource`
   * (`light`…), from what the user typed: an id, a name… `params` holds the
   * parameters resolved so far, in path order; `exact` refuses partial names.
   */
  resolve?(
    resource: string,
    value: string,
    context: { params: Record<string, unknown>; exact: boolean },
  ): Promise<string>;
  /** The server's events, until the connection closes or `signal` aborts. Needed by `watch`. */
  events?(options: { signal: AbortSignal }): AsyncIterable<WatchMessage>;
}

/** What one command run knows when it opens its client. */
export interface Invocation {
  /** An option given on the command line, at any level of the group. */
  option: <T>(key: string) => T | undefined;
  env: CliRuntime["env"];
  fetch: CliRuntime["fetch"];
  /** Writes a warning for the human on stderr. */
  warn: (message: string) => void;
  /** `--verbose` or `DDF_VERBOSE`: warnings carry their details. */
  verbose: boolean;
  /** The saved config, where credentials live. */
  config: ConfigFile;
  /** The `WebSocket` class events are read with. */
  WebSocket: CliRuntime["WebSocket"];
}

/**
 * A group of commands generated from an entry point of the API client
 * (`store`, later `gateway`). Every endpoint `<module>.<key>` that is not
 * `internal` becomes `<group> <module> <key in kebab-case>`, next to the
 * `<group> api` escape hatch.
 */
export interface EndpointGroup {
  name: string;
  aliases?: string[];
  description: string;
  /** The client's endpoint modules, by module name. Values that are not endpoints are ignored. */
  modules: Record<string, Record<string, unknown>>;
  /** Options accepted at every level of the group, such as `-s, --store-url`. Called once per command. */
  options(): Option[];
  /** Narrows which endpoints get a command. Internal endpoints never do. */
  include?(endpoint: EndpointDefinition, name: { module: string; key: string }): boolean;
  connect(invocation: Invocation): GroupClient | Promise<GroupClient>;
  /** The file name of a download the server does not name (`<id>.ddb`). */
  fileName?(endpoint: EndpointDefinition, params: Record<string, unknown>): string;
  /** How `<group> api <METHOD> <path>` reads `path`, shown in its help. */
  rawPathHelp: string;
  hints?: ErrorHints;
  /**
   * Hand-written commands. Each one replaces, in place, the generated command
   * of the same path `<group> <module> <name>` (or of the endpoint it
   * `replaces`), even for an endpoint the generator leaves out (files), and
   * gets the group's options.
   */
  commands?: HandWrittenCommand[];
  /**
   * Adds `<group> <module> watch [ids…]` to every module whose endpoints carry
   * `events`, and `command` (`<group> watch`) at the root.
   */
  watch?: WatchSupport;
}

/** How a group's events relate to its modules, for `watch`. */
export interface WatchSupport {
  /**
   * The id of the resource an event concerns in the module whose events are
   * `r` (a light's id, the group of a `scene-called`), or `undefined`.
   */
  subject(event: Record<string, unknown>, r: string): string | undefined;
  /** The modules whose watch takes `--device <mac>`. */
  device: string[];
  /**
   * The schemas of the events `<module> watch` prints for the module whose
   * events are `r`: an `--until` path none of them has gets a warning.
   */
  schemas?(r: string): z.ZodType[];
  /** A hand-written command added at the root of the group, such as `<group> watch`. */
  command?(context: CliContext, addGroupOptions: (command: Command) => Command): Command;
}

/** A command written by hand in a generated group, such as `store bundle upload`. */
export interface HandWrittenCommand {
  module: string;
  /** The key of the endpoint it replaces, when the command has another name (`uploadBundle` → `upload`). */
  replaces?: string;
  create(context: CliContext): Command;
}

const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/** Form parameters (files) cannot be given on the command line: those endpoints get hand-written commands. */
function takesFiles(endpoint: EndpointDefinition) {
  return Object.values(endpoint.params).some((param) => param.in === "form");
}

function endpointsOf(group: EndpointGroup) {
  return Object.entries(group.modules).flatMap(([module, members]) =>
    Object.entries(members)
      .filter((entry): entry is [string, EndpointDefinition] => isEndpoint(entry[1]))
      .map(([key, endpoint]) => ({ module, key, endpoint })),
  );
}

/**
 * The modules that get a `watch`: those whose endpoints carry `events`, with
 * their list (`GET /<events>`) and the resource their ids designate.
 */
function watchedModules(group: EndpointGroup): WatchedModule[] {
  const found = new Map<string, WatchedModule>();
  for (const { module, endpoint } of endpointsOf(group)) {
    if (!endpoint.events || found.has(module)) continue;
    const events = endpoint.events;
    const members = endpointsOf(group).filter((entry) => entry.module === module);
    const list = members.find(
      (entry) => entry.endpoint.method === "GET" && entry.endpoint.path === `/${events}`,
    )?.endpoint;
    const resource = members
      .flatMap((entry) => Object.values(entry.endpoint.params))
      .find((param) => param.in === "path" && param.resource)?.resource;
    if (!list || !resource) continue;
    found.set(module, {
      module,
      events,
      resource,
      list,
      device: group.watch?.device.includes(module) ?? false,
    });
  }
  return [...found.values()];
}

/** Options every command of the group accepts: the group's own, output, read-only and verbose. */
function addGroupOptions(command: Command, group: EndpointGroup) {
  for (const option of group.options()) command.addOption(option);
  addOutputOptions(command);
  addReadOnlyOption(command);
  addVerboseOption(command);
  return command;
}

function sampleOf(definition: { sample?: unknown }): unknown {
  return typeof definition.sample === "function"
    ? (definition.sample as () => unknown)()
    : definition.sample;
}

function shellWord(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}

function exampleOf(path: string, plan: ParameterPlan): string | undefined {
  const words = [path];
  for (const { param, definition } of plan.positionals) {
    const sample = sampleOf(definition);
    words.push(sample === undefined ? `<${param}>` : shellWord(sample));
  }
  for (const flag of plan.flags) {
    const sample = sampleOf(flag.definition);
    if (sample === undefined || flag.secret) continue;
    if (flag.shape.kind === "boolean") words.push(sample ? `--${flag.flag}` : `--no-${flag.flag}`);
    else words.push(`--${flag.flag}`, shellWord(sample));
  }
  return words.length > 1 ? words.join(" ") : undefined;
}

function flagOptions(flag: FlagPlan): Option[] {
  const { definition, shape } = flag;
  if (flag.secret) {
    const option = new Option(
      stdinFlag(flag.param),
      `Read ${flag.param} from stdin. ${definition.description} A secret is never given on the command line.`,
    );
    annotateOption(option, { type: "boolean" });
    return [option];
  }
  if (shape.kind === "boolean" && !flag.repeatable) {
    const on = new Option(`--${flag.flag}`, definition.description);
    const off = new Option(`--no-${flag.flag}`, `Set ${flag.param} to false`);
    annotateOption(on, { type: "boolean" });
    return [on, off];
  }
  const option = new Option(
    `--${flag.flag} <${shape.kind === "number" ? "number" : "value"}>`,
    definition.description,
  );
  if (shape.choices) option.choices(shape.choices);
  if (flag.repeatable) {
    option.argParser((value: string, previous: unknown[] | undefined) => [
      ...(previous ?? []),
      value,
    ]);
  }
  annotateOption(option, { type: shape.kind, repeatable: flag.repeatable });
  return [option];
}

function addBodyOption(command: Command) {
  const option = new Option(
    "--body <json>",
    "The request body as JSON: inline, @<file>, or - for stdin. Flags are merged on top.",
  );
  annotateOption(option, { type: "json" });
  command.addOption(option);
}

/** Flag values given on the command line, typed, by parameter name. */
function flagValues(command: Command, flags: FlagPlan[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const flag of flags) {
    if (flag.secret) continue;
    const key = new Option(`--${flag.flag}`).attributeName();
    if (command.getOptionValueSource(key) !== "cli") continue;
    const value = command.getOptionValue(key) as unknown;
    values[flag.param] = Array.isArray(value)
      ? value.map((item) => coerce(String(item), flag.shape))
      : typeof value === "string"
        ? coerce(value, flag.shape)
        : value;
  }
  return values;
}

function bodyReader(runtime: CliRuntime) {
  return {
    file: (path: string) => fs.readFile(path, "utf8"),
    stdin: () => readAll(runtime.stdin),
  };
}

/** What a command of the group knows when it opens its client; hand-written commands too. */
export function invocation(command: Command, context: CliContext): Invocation {
  const { runtime } = context;
  return {
    option: (key) => commandLineOption(command, key),
    env: runtime.env,
    fetch: runtime.fetch,
    warn: (message) => writeWarning(runtime, message),
    verbose: isVerbose(command, runtime.env),
    config: context.config,
    WebSocket: runtime.WebSocket,
  };
}

function showSecretsOption() {
  return new Option(
    "--show-secrets",
    "Print secret fields (private_key…) and other secrets instead of masking them",
  );
}

/** Whether `--body` was given inline, where a secret would show in the shell history. */
function isInlineBody(value: string | undefined) {
  return value !== undefined && value !== "-" && !value.startsWith("@");
}

/** The secret flags given as `--<flag>-stdin`, read from stdin. */
async function secretValues(
  command: Command,
  flags: FlagPlan[],
  runtime: CliRuntime,
  bodyFromStdin: boolean,
): Promise<Record<string, unknown>> {
  const given = flags.filter(
    (flag) =>
      flag.secret &&
      command.getOptionValueSource(new Option(stdinFlag(flag.param)).attributeName()) === "cli",
  );
  if (given.length + (bodyFromStdin ? 1 : 0) > 1) {
    throw usageError(
      "Only one value can be read from stdin.",
      "Put the other values in --body @<file>, or run the command once per secret.",
      "stdin_conflict",
    );
  }
  const values: Record<string, unknown> = {};
  for (const flag of given) {
    values[flag.param] = await readStdinSecret(runtime, stdinFlag(flag.param));
  }
  return values;
}

function endpointCommand(
  group: EndpointGroup,
  context: CliContext,
  name: { module: string; key: string },
  endpoint: EndpointDefinition,
  secrets: Set<string>,
): Command {
  const plan = planParameters(endpoint);
  const binary = endpoint.response.type === "blob";
  const command = new Command(kebabCase(name.key)).description(endpoint.description);
  for (const { param, definition } of plan.positionals) {
    command.argument(`<${param}>`, definition.description);
  }
  for (const flag of plan.flags) {
    for (const option of flagOptions(flag)) command.addOption(option);
  }
  if (plan.takesBody) addBodyOption(command);
  if (binary) {
    command.addOption(
      new Option(
        "--out-file <path>",
        "Where to save the file: a path, or - for stdout (never a terminal). Default: the server's file name, in the current directory",
      ),
    );
  }
  if (mayReturnSecrets(endpoint, secrets)) command.addOption(showSecretsOption());
  if (endpoint.destructive) addYesOption(command);
  addGroupOptions(command, group);

  const path = `ddf-tools ${group.name} ${name.module} ${command.name()}`;
  const example = exampleOf(path, plan);
  if (example) command.addHelpText("after", `\nExample:\n  ${example}`);

  annotateCommand(command, {
    destructive: endpoint.destructive,
    endpoint: { method: endpoint.method, path: endpoint.path },
    arguments: Object.fromEntries(
      plan.positionals
        .filter(({ definition }) => definition.resource)
        .map(({ param, definition }) => [param, { resource: definition.resource }]),
    ),
    body: plan.bodySchema,
  });

  command.action(async (...args: unknown[]) => {
    const self = args.at(-1) as Command;
    await rethrowWithHints(group.hints, async () => {
      const { runtime } = context;
      const format = await resolveOutputFormat(context, self);
      if (endpoint.method !== "GET") {
        assertWritable(self, runtime.env, `call ${endpoint.method} ${endpoint.path}`);
      }
      const outFile = self.getOptionValue("outFile") as string | undefined;
      if (binary) assertBinaryDestination(runtime, outFile);
      const bodyFlag = self.getOptionValue("body") as string | undefined;
      const body =
        bodyFlag === undefined
          ? undefined
          : plan.whole
            ? await parseBody(bodyFlag, bodyReader(runtime), { any: true })
            : await parseBody(bodyFlag, bodyReader(runtime));
      // A generated command takes a secret only from its own --<field>-stdin flag.
      assertNoSecretArgument(
        plan.whole ? undefined : (body as Record<string, unknown> | undefined),
        secrets,
        "--body",
        (field) => `Read it from stdin with ${stdinFlag(field)}.`,
      );
      const positionals = self.processedArgs as string[];
      const params = collectParams(plan, {
        positionals,
        flags: {
          ...flagValues(self, plan.flags),
          ...(await secretValues(self, plan.flags, runtime, bodyFlag === "-")),
        },
        body,
      });
      if (endpoint.destructive) {
        await confirmDestructive(runtime, self, `"${[path, ...positionals].join(" ")}"`);
      }
      const client = await group.connect(invocation(self, context));
      for (const { param, definition } of plan.positionals) {
        const value = params[param];
        if (!definition.resource || !client.resolve || typeof value !== "string") continue;
        // A dry run takes an id as given: checking it would need the list's response.
        if (context.dry.enabled && /^\d+$/.test(value)) continue;
        params[param] = await client.resolve(definition.resource, value, {
          params,
          exact: endpoint.destructive,
        });
      }
      // Names are resolved: this request is the command's only one left.
      context.dry.final = true;
      const data = await client.request(endpoint, params, { raw: false });
      if (binary) {
        await saveDownload(runtime, format, data as Blob, {
          outFile,
          fallbackName: group.fileName?.(endpoint, params) ?? `${command.name()}.bin`,
        });
        return;
      }
      const shown =
        commandLineOption<boolean>(self, "showSecrets") === true
          ? data
          : maskSecrets(data, secrets);
      writeResult(runtime, format, shown, { columns: endpoint.display?.columns });
    });
  });
  return command;
}

/** `--param key=value`, repeatable. */
function collectParam(value: string, previous: Record<string, string> = {}) {
  const index = value.indexOf("=");
  if (index <= 0) {
    throw usageError(`Invalid --param "${value}".`, "Write it as --param key=value.");
  }
  return { ...previous, [value.slice(0, index)]: value.slice(index + 1) };
}

function namedParams(endpoint: EndpointDefinition, given: Record<string, string>) {
  const plan = planParameters(endpoint);
  const shapes = new Map(plan.flags.map((flag) => [flag.param, flag]));
  const params: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(given)) {
    const flag = shapes.get(key);
    params[key] = flag
      ? flag.repeatable
        ? [coerce(value, flag.shape)]
        : coerce(value, flag.shape)
      : value;
  }
  return params;
}

function isEmptySuccess(error: unknown) {
  return (
    error instanceof ApiError &&
    error.code === "invalid_body" &&
    error.status !== undefined &&
    error.status >= 200 &&
    error.status < 300 &&
    error.details === ""
  );
}

/** A raw `api` call: each field of an object body is a body parameter; any other body is sent whole. */
function rawEndpoint(method: HttpMethod, path: string, body: unknown) {
  if (body !== undefined && !isRecord(body)) {
    return {
      method,
      path,
      category: "api",
      destructive: false,
      description: `${method} ${path}`,
      params: { body: { in: "json" as const, schema: z.unknown(), description: "The body." } },
      response: { type: "json" as const, schema: z.unknown() },
    } satisfies EndpointDefinition;
  }
  return {
    method,
    path,
    category: "api",
    destructive: false,
    description: `${method} ${path}`,
    params: Object.fromEntries(
      Object.keys((body as Record<string, unknown> | undefined) ?? {}).map((key) => [
        key,
        { in: "body" as const, schema: z.unknown(), description: key },
      ]),
    ),
    response: { type: "json" as const, schema: z.unknown() },
  } satisfies EndpointDefinition;
}

function apiCommand(group: EndpointGroup, context: CliContext, secrets: Set<string>): Command {
  const named = new Map(
    endpointsOf(group)
      .filter(({ endpoint }) => !endpoint.internal && !takesFiles(endpoint))
      .map(({ module, key, endpoint }) => [`${module}.${key}`, endpoint]),
  );
  const command = new Command("api")
    .description(
      "Call any endpoint: a raw path (`api GET <path>`) or a named endpoint (`api <module.key> --param k=v`). The output is always JSON.",
    )
    .argument("<target>", "An HTTP method followed by a path, or a named endpoint (module.key)")
    .argument("[path]", "The raw path, after the method")
    .addOption(
      new Option("--param <key=value>", "A parameter of a named endpoint, repeatable").argParser(
        collectParam,
      ),
    );
  addBodyOption(command);
  command.addOption(new Option("--raw", "Print the response as received, not normalized"));
  command.addOption(showSecretsOption());
  addYesOption(command);
  addGroupOptions(command, group);
  command.addHelpText(
    "after",
    `\nRaw paths: ${group.rawPathHelp}\nNamed endpoints: ${[...named.keys()].join(", ")}`,
  );
  annotateCommand(command, { destructive: false });

  command.action(async (target: string, path: string | undefined, _options, self: Command) => {
    await rethrowWithHints(group.hints, async () => {
      const { runtime } = context;
      await resolveOutputFormat(context, self);
      const bodyFlag = self.getOptionValue("body") as string | undefined;
      const body =
        bodyFlag === undefined
          ? undefined
          : await parseBody(bodyFlag, bodyReader(runtime), { any: true });
      const fields = isRecord(body) ? body : undefined;
      const secretHint = () =>
        "Give the body with --body @<file> or --body -, or use the generated command and its --<field>-stdin flag.";
      if (isInlineBody(bodyFlag)) {
        assertNoSecretArgument(fields, secrets, "an inline --body", secretHint);
      }
      const paramValues = self.getOptionValue("param") as Record<string, string> | undefined;
      assertNoSecretArgument(
        paramValues,
        secrets,
        "--param",
        (field) => `${secretHint()} Here: ${stdinFlag(field)}.`,
      );
      const raw = self.getOptionValue("raw") === true;

      let endpoint: EndpointDefinition;
      let params: Record<string, unknown>;
      let rawPath = false;
      const method = target.toUpperCase() as HttpMethod;
      if (METHODS.includes(method)) {
        if (!path?.startsWith("/")) {
          throw usageError(`Give the path after ${method}, starting with "/".`, group.rawPathHelp);
        }
        if (self.getOptionValue("param") !== undefined) {
          throw usageError(
            "--param only applies to a named endpoint.",
            "Put the values in the path or in --body.",
          );
        }
        if (method === "GET" && body !== undefined) {
          throw usageError("A GET request has no body.", "Put query parameters in the path.");
        }
        endpoint = rawEndpoint(method, path, body);
        params = body === undefined ? {} : fields ? { ...fields } : { body };
        rawPath = true;
      } else {
        const found = named.get(target);
        if (!found) {
          throw usageError(
            `Unknown endpoint "${target}".`,
            `Use an HTTP method and a path, or one of: ${[...named.keys()].join(", ")}.`,
            "unknown_endpoint",
          );
        }
        if (path !== undefined) {
          throw usageError(
            `A named endpoint takes no path ("${path}").`,
            "Give its parameters with --param key=value.",
          );
        }
        if (found.response.type === "blob") {
          throw usageError(
            `${target} returns a file, which api cannot print as JSON.`,
            "Use the generated command for this endpoint.",
          );
        }
        endpoint = found;
        const whole = Object.entries(found.params).find(([, param]) => param.in === "json")?.[0];
        if (body !== undefined && !whole && !fields) {
          throw usageError(
            `${target} takes its body as an object of fields.`,
            "Wrap the fields in an object: --body '{\"field\": …}'.",
            "invalid_body",
          );
        }
        params = {
          ...(whole ? (body === undefined ? {} : { [whole]: body }) : fields),
          ...namedParams(found, paramValues ?? {}),
        };
      }
      if (endpoint.method !== "GET") {
        assertWritable(self, runtime.env, `call ${endpoint.method} ${endpoint.path}`);
      }
      if (endpoint.destructive) {
        await confirmDestructive(runtime, self, `"${endpoint.method} ${endpoint.path}"`);
      }
      const client = await group.connect(invocation(self, context));
      if (rawPath)
        endpoint = { ...endpoint, path: client.rawPath?.(endpoint.path) ?? endpoint.path };
      context.dry.final = true;
      const data = await client.request(endpoint, params, { raw }).catch((error: unknown) => {
        // A raw path cannot know its response type: an empty success (204) is `null`.
        if (rawPath && isEmptySuccess(error)) return null;
        throw error;
      });
      const shown =
        commandLineOption<boolean>(self, "showSecrets") === true
          ? data
          : maskSecrets(data, secrets);
      writeResult(runtime, "json", shown ?? null);
    });
  });
  return command;
}

/**
 * Builds `<group>` and its commands: one subcommand per module that has at
 * least one generated endpoint, plus `api`.
 */
/**
 * `group` without its commands: its name, description and options, as the
 * root help lists it. For a run that does not reach the group.
 */
export function createGroupPlaceholder(group: EndpointGroup): Command {
  const root = new Command(group.name).description(group.description);
  if (group.aliases) root.aliases(group.aliases);
  return addGroupOptions(root, group);
}

export function createGroupCommand(group: EndpointGroup, context: CliContext): Command {
  const root = new Command(group.name).description(group.description);
  if (group.aliases) root.aliases(group.aliases);
  addGroupOptions(root, group);

  const exposed = endpointsOf(group).filter(({ endpoint }) => !endpoint.internal);
  const secrets = secretFieldsOf(exposed.map(({ endpoint }) => endpoint));
  const handWritten = new Map<string, Command>(
    (group.commands ?? []).map((written) => {
      const command = written.create(context);
      const name = written.replaces ? kebabCase(written.replaces) : command.name();
      return [`${written.module} ${name}`, command];
    }),
  );
  const modules = new Map<string, Command>();
  for (const { module, key, endpoint } of exposed) {
    const path = `${module} ${kebabCase(key)}`;
    const written = handWritten.get(path);
    handWritten.delete(path);
    if (!written && takesFiles(endpoint)) continue;
    if (!written && group.include && !group.include(endpoint, { module, key })) continue;
    let parent = modules.get(module);
    if (!parent) {
      parent = addGroupOptions(new Command(module).description(endpoint.category), group);
      modules.set(module, parent);
      root.addCommand(parent);
    }
    parent.addCommand(
      written
        ? addGroupOptions(written, group)
        : endpointCommand(group, context, { module, key }, endpoint, secrets),
    );
  }
  for (const path of handWritten.keys()) {
    throw new Error(`${group.name} ${path}: a hand-written command must replace an endpoint.`);
  }
  if (modules.has("api")) throw new Error(`${group.name}: a module cannot be named "api".`);
  const withGroupOptions = (command: Command) => addGroupOptions(command, group);
  if (group.watch) {
    for (const watched of watchedModules(group)) {
      const parent = modules.get(watched.module);
      if (!parent) continue;
      parent.addCommand(moduleWatchCommand(group, context, watched, withGroupOptions));
    }
    const command = group.watch.command?.(context, withGroupOptions);
    if (command) root.addCommand(command);
  }
  root.addCommand(apiCommand(group, context, secrets));
  return root;
}
