import type { EndpointDefinition, ParamDefinition } from "@deconz-community/api-client/store";
import { z } from "zod";
import { usageError } from "../core/errors";

type ScalarKind = "string" | "number" | "boolean";

/** How a scalar parameter reads from the command line. */
export interface ScalarShape {
  kind: ScalarKind;
  choices?: string[];
}

/** A parameter given as `--<flag>`: a query parameter, or a scalar field of the body. */
export interface FlagPlan {
  param: string;
  /** The flag without dashes: the parameter name in kebab-case (`show-deprecated`). */
  flag: string;
  definition: ParamDefinition;
  shape: ScalarShape;
  /** A query array: the flag can be repeated. */
  repeatable: boolean;
  /** A secret: read from stdin with `--<flag>-stdin`, never given on the command line. */
  secret: boolean;
}

/** How an endpoint's parameters map to the command line. */
export interface ParameterPlan {
  /** Path parameters, as positionals in path order. */
  positionals: Array<{ param: string; definition: ParamDefinition }>;
  flags: FlagPlan[];
  /** Whether the endpoint takes a JSON body, given by `--body`. */
  takesBody: boolean;
  /** The JSON Schema of `--body`, computed on demand (only the catalogue needs it). */
  bodySchema(): Record<string, unknown> | undefined;
  /**
   * The parameter that is the whole JSON body (`in: "json"`, a list…): `--body`
   * gives its value, which is not an object of fields.
   */
  whole?: string;
}

export function kebabCase(name: string): string {
  return name
    .replace(/_/g, "-")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
}

interface ZodDefinition {
  type: string;
  innerType?: z.ZodType;
  element?: z.ZodType;
  entries?: Record<string, string | number>;
  values?: unknown[];
}

const definitionOf = (schema: z.ZodType) =>
  (schema as unknown as { _zod: { def: ZodDefinition } })._zod.def;

const WRAPPERS = new Set(["optional", "nullable", "default", "prefault", "catch", "readonly"]);

function unwrap(schema: z.ZodType): z.ZodType {
  let current = schema;
  for (let def = definitionOf(current); WRAPPERS.has(def.type); def = definitionOf(current)) {
    current = def.innerType!;
  }
  return current;
}

/** The scalar a schema holds once its `optional`/`nullable`/`default` wrappers are removed. */
export function scalarShape(schema: z.ZodType): ScalarShape | undefined {
  const def = definitionOf(unwrap(schema));
  switch (def.type) {
    case "string":
      return { kind: "string" };
    case "number":
    case "int":
      return { kind: "number" };
    case "boolean":
      return { kind: "boolean" };
    case "enum": {
      const values = Object.values(def.entries ?? {});
      if (values.every((value) => typeof value === "string")) {
        return { kind: "string", choices: values as string[] };
      }
      return undefined;
    }
    case "literal": {
      const values = def.values ?? [];
      if (values.every((value) => typeof value === "string")) {
        return { kind: "string", choices: values as string[] };
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

function arrayItemShape(schema: z.ZodType): ScalarShape | undefined {
  const def = definitionOf(unwrap(schema));
  return def.type === "array" && def.element ? scalarShape(def.element) : undefined;
}

/**
 * Maps an endpoint's parameters to the command line: path parameters become
 * positionals in path order, query parameters and scalar body fields become
 * flags, and the whole body is also accepted as JSON by `--body`. Hidden
 * parameters (`knownParam: "hidden"`) are left out. Throws when a parameter
 * cannot be given on the command line at all (form fields, query objects).
 */
export function planParameters(endpoint: EndpointDefinition): ParameterPlan {
  const entries = Object.entries(endpoint.params).filter(
    ([, definition]) => definition.knownParam !== "hidden",
  );
  const pathOrder = [...endpoint.path.matchAll(/:([A-Za-z_]\w*)/g)].map((match) => match[1]);
  const positionals = entries
    .filter(([, definition]) => definition.in === "path")
    .sort(([a], [b]) => pathOrder.indexOf(a) - pathOrder.indexOf(b))
    .map(([param, definition]) => ({ param, definition }));

  const flags: FlagPlan[] = [];
  const bodyShape: Record<string, z.ZodType> = {};
  const whole = entries.find(([, definition]) => definition.in === "json");
  for (const [param, definition] of entries) {
    if (definition.in === "path" || definition.in === "json") continue;
    if (definition.in === "form") {
      throw new Error(
        `${endpoint.method} ${endpoint.path}: form parameter "${param}" needs a hand-written command.`,
      );
    }
    if (definition.in === "body") bodyShape[param] = definition.schema;
    const shape = scalarShape(definition.schema);
    const item = shape ? undefined : arrayItemShape(definition.schema);
    // Two parameters with the same flag (`UTC` and `utc`): the first one keeps it, the other is given by `--body`.
    const taken = flags.some((flag) => flag.flag === kebabCase(param));
    if ((shape || (item && definition.in === "query")) && !taken) {
      flags.push({
        param,
        flag: kebabCase(param),
        definition,
        shape: (shape ?? item)!,
        repeatable: !shape,
        secret: definition.secret === true,
      });
    } else if (definition.in === "query") {
      throw new Error(
        `${endpoint.method} ${endpoint.path}: query parameter "${param}" is not a scalar.`,
      );
    }
  }

  const toJSONSchema = (schema: z.ZodType) =>
    z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  if (whole) {
    return {
      positionals,
      flags,
      takesBody: true,
      bodySchema: () => toJSONSchema(whole[1].schema),
      whole: whole[0],
    };
  }
  const takesBody = Object.keys(bodyShape).length > 0;
  return {
    positionals,
    flags,
    takesBody,
    bodySchema: () => (takesBody ? toJSONSchema(z.strictObject(bodyShape)) : undefined),
  };
}

/** Turns a command-line string into the value a scalar parameter expects. */
export function coerce(value: string, shape: ScalarShape): unknown {
  if (shape.kind === "number") {
    const number = Number(value);
    return value.trim() === "" || Number.isNaN(number) ? value : number;
  }
  if (shape.kind === "boolean") {
    if (value === "true") return true;
    if (value === "false") return false;
    return value;
  }
  return value;
}

/**
 * The parameters of one call: `body` (from `--body`) first, then positionals
 * and flags on top. Validation is left to the client, which rejects unknown
 * keys and wrong types with an `invalid_params` error.
 */
export function collectParams(
  plan: ParameterPlan,
  input: {
    positionals: string[];
    /** Flag values by parameter name, already typed. */
    flags: Record<string, unknown>;
    /** What `--body` gave: an object of fields, or the whole body's value when `plan.whole` is set. */
    body?: unknown;
  },
): Record<string, unknown> {
  const params: Record<string, unknown> = plan.whole
    ? input.body === undefined
      ? {}
      : { [plan.whole]: input.body }
    : { ...(input.body as Record<string, unknown> | undefined) };
  plan.positionals.forEach(({ param }, index) => {
    if (input.positionals[index] !== undefined) params[param] = input.positionals[index];
  });
  for (const [param, value] of Object.entries(input.flags)) {
    if (value !== undefined) params[param] = value;
  }
  return params;
}

type BodyReader = { file(path: string): Promise<string>; stdin(): Promise<string> };

/**
 * Parses `--body`: inline JSON, `@<file>` or `-` for stdin. The body must be a
 * JSON object, unless `any` accepts any JSON value (a whole body that is a list…).
 */
export async function parseBody(value: string, read: BodyReader): Promise<Record<string, unknown>>;
export async function parseBody(
  value: string,
  read: BodyReader,
  options: { any: true },
): Promise<unknown>;
export async function parseBody(
  value: string,
  read: BodyReader,
  options: { any?: boolean } = {},
): Promise<unknown> {
  let text: string;
  let source: string;
  if (value === "-") {
    text = await read.stdin();
    source = "stdin";
  } else if (value.startsWith("@")) {
    source = value.slice(1);
    try {
      text = await read.file(source);
    } catch (error) {
      throw usageError(
        `Cannot read the --body file ${source}: ${error instanceof Error ? error.message : String(error)}`,
        "Give --body inline JSON, @<file> or - for stdin.",
        "invalid_body",
      );
    }
  } else {
    text = value;
    source = "--body";
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw usageError(
      `The body from ${source} is not valid JSON.`,
      "Give --body inline JSON, @<file> or - for stdin.",
      "invalid_body",
    );
  }
  if (options.any) return data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw usageError(
      `The body from ${source} must be a JSON object.`,
      "Wrap the fields in an object: --body '{\"field\": …}'.",
      "invalid_body",
    );
  }
  return data as Record<string, unknown>;
}
