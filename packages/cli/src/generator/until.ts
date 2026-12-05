import type { z } from "zod";
import { usageError } from "../core/errors";

/** What `--until` accepts, for the hint of a malformed expression. */
export const UNTIL_GRAMMAR =
  "Write path[operator value]: a dotted path into the event (state.buttonevent; a number indexes an array), " +
  "then =, !=, <, <=, > or >= and a value, or the path alone to test that the field is present. " +
  "A value is a number, true/false or null as written, otherwise text, and only matches a field of the same type, " +
  'except that a number also matches the same text (id=5 matches "id": "5"). ' +
  "a|b matches either value; \\| and \\, are a literal | and ,. Repeat --until to require several conditions on the same event.";

/** The operators, longest first so `<=` is not read as `<`. */
const OPERATORS = ["!=", "<=", ">=", "=", "<", ">"] as const;
type Operator = (typeof OPERATORS)[number];

/** One `--until` condition: `path[operator value]`; a bare path tests presence. */
export interface UntilCondition {
  /** The expression as given. */
  source: string;
  path: string[];
  operator: Operator | undefined;
  /** The alternatives `a|b`, unescaped: the condition holds for any of them. */
  values: string[];
}

/** Splits `a|b` on its unescaped `|`, and reads `\|` and `\,` as literals. */
function alternatives(text: string): string[] {
  const values = [""];
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    const next = text[index + 1];
    if (char === "\\" && (next === "|" || next === ",")) {
      values[values.length - 1] += next;
      index++;
    } else if (char === "|") values.push("");
    else values[values.length - 1] += char;
  }
  return values;
}

function invalid(expression: string, reason: string) {
  return usageError(`Invalid --until "${expression}": ${reason}.`, UNTIL_GRAMMAR, "invalid_until");
}

/** Reads one `--until` expression; a malformed one throws a usage error (exit code 2). */
export function parseUntil(expression: string): UntilCondition {
  const at = expression.search(/[=!<>]/);
  const path = (at < 0 ? expression : expression.slice(0, at)).split(".");
  if (path.some((segment) => segment === ""))
    throw invalid(expression, "the path has an empty part");
  if (at < 0) return { source: expression, path, operator: undefined, values: [] };
  const rest = expression.slice(at);
  const operator = OPERATORS.find((candidate) => rest.startsWith(candidate));
  if (!operator) throw invalid(expression, `"${rest[0]}" is not an operator`);
  const values = alternatives(rest.slice(operator.length));
  if (values.some((value) => value === "")) {
    throw invalid(expression, `a value is missing after "${operator}"`);
  }
  return { source: expression, path, operator, values };
}

function valueAt(event: unknown, path: string[]): unknown {
  let current = event;
  for (const segment of path) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** A number as written in JSON: `5`, `-1.5`, `2e3`. */
const NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** A value as written: a number, `true`/`false`, `null`, otherwise the text itself. */
function typed(text: string): unknown {
  if (NUMBER.test(text)) return Number(text);
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null") return null;
  return text;
}

/**
 * The value `text` stands for when compared with `field`: typed as written,
 * except that a number compared with a text field stays the text as written,
 * so `id=5` matches the `"id": "5"` deCONZ sends (and `id=5.0` does not).
 */
function valueFor(text: string, field: unknown): unknown {
  const value = typed(text);
  return typeof value === "number" && typeof field === "string" ? text : value;
}

/** Whether `value` can be compared with `field`: both of the same JSON type. */
function sameType(value: unknown, field: unknown) {
  return value === null || field === null ? value === field : typeof value === typeof field;
}

function compare(operator: Exclude<Operator, "!=">, field: unknown, value: unknown): boolean {
  if (operator === "=") return value === field;
  if (typeof field !== "number" || typeof value !== "number") return false;
  switch (operator) {
    case "<":
      return field < value;
    case "<=":
      return field <= value;
    case ">":
      return field > value;
    case ">=":
      return field >= value;
  }
}

function holds(condition: UntilCondition, event: unknown): boolean {
  const field = valueAt(event, condition.path);
  if (field === undefined) return false;
  if (condition.operator === undefined) return true;
  const values = condition.values.map((text) => valueFor(text, field));
  // A value of another type than the field never matches (`on=1` is not `"on": true`), and makes `!=` false.
  if (condition.operator === "!=") {
    return values.every((value) => sameType(value, field) && value !== field);
  }
  const operator = condition.operator;
  return values.some((value) => sameType(value, field) && compare(operator, field, value));
}

/** Whether `event` meets every condition. */
export function untilMet(conditions: UntilCondition[], event: unknown): boolean {
  return conditions.every((condition) => holds(condition, event));
}

/** The zod definition fields `pathKnown` walks through. */
interface SchemaDefinition {
  type: string;
  shape?: Record<string, z.ZodType>;
  options?: z.ZodType[];
  innerType?: z.ZodType;
  in?: z.ZodType;
  valueType?: z.ZodType;
  element?: z.ZodType;
}

/**
 * Whether `schema` describes the field at `path`: an object key of its shape
 * (the catch-all of a loose object does not count), any key of a record, an
 * index of an array, any option of a union. Under `unknown`, any path is known.
 */
export function pathKnown(schema: z.ZodType, path: string[]): boolean {
  const definition = (schema as unknown as { _zod: { def: SchemaDefinition } })._zod.def;
  const [segment, ...rest] = path;
  switch (definition.type) {
    case "unknown":
    case "any":
      return true;
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "readonly":
    case "catch":
    case "nonoptional":
      return pathKnown(definition.innerType!, path);
    case "pipe":
      return pathKnown(definition.in!, path);
    case "union":
      return definition.options!.some((option) => pathKnown(option, path));
  }
  if (segment === undefined) return true;
  switch (definition.type) {
    case "object": {
      const field = definition.shape![segment];
      return field !== undefined && pathKnown(field, rest);
    }
    case "record":
      return pathKnown(definition.valueType!, rest);
    case "array":
      return /^\d+$/.test(segment) && pathKnown(definition.element!, rest);
    default:
      return false;
  }
}
