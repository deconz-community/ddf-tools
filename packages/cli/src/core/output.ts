import type { ResponseMismatch } from "@deconz-community/api-client/gateway";
import { toDotPath } from "zod/v4/core";
import type { OutputFormat } from "./config";
import type { Failure } from "./errors";
import { colorEnabled, type CliRuntime } from "./runtime";
import { isRecord } from "./record";

const DEFAULT_COLUMNS = ["id", "name", "type"];

const bold = (text: string, color: boolean) => (color ? `\u001B[1m${text}\u001B[22m` : text);
const red = (text: string, color: boolean) => (color ? `\u001B[31m${text}\u001B[39m` : text);
const dim = (text: string, color: boolean) => (color ? `\u001B[2m${text}\u001B[22m` : text);
const yellow = (text: string, color: boolean) => (color ? `\u001B[33m${text}\u001B[39m` : text);

function scalar(value: unknown): string {
  if (value === undefined) return "";
  if (value === null) return "null";
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value as number | boolean | bigint);
}

/** `{ a: { b: [1] } }` → `[["a.b.0", "1"]]`; empty objects and arrays stay visible. */
function flatten(value: unknown, prefix = ""): Array<[string, string]> {
  if (Array.isArray(value) || isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return [[prefix, Array.isArray(value) ? "[]" : "{}"]];
    return entries.flatMap(([key, item]) => flatten(item, prefix ? `${prefix}.${key}` : key));
  }
  return [[prefix, scalar(value)]];
}

function valueAt(row: unknown, column: string): unknown {
  let current = row;
  for (const key of column.split(".")) {
    if (!isRecord(current) && !Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function keyValues(value: unknown, color: boolean): string[] {
  const entries = flatten(value);
  const width = Math.max(...entries.map(([key]) => key.length));
  return entries.map(([key, text]) => (key ? `${bold(key.padEnd(width), color)}  ${text}` : text));
}

function table(rows: unknown[], columns: string[], color: boolean): string[] {
  const cells = rows.map((row) => columns.map((column) => scalar(valueAt(row, column))));
  const widths = columns.map((column, index) =>
    Math.max(column.length, ...cells.map((line) => line[index]!.length)),
  );
  const line = (values: string[]) =>
    values
      .map((text, index) => (index === values.length - 1 ? text : text.padEnd(widths[index]!)))
      .join("  ");
  return [bold(line(columns), color), ...cells.map(line)];
}

/** `{ "1": {…}, "2": {…} }`, a collection keyed by id (the gateway's lists), as rows with their `id`. */
function keyedRows(data: Record<string, unknown>): unknown[] | undefined {
  const entries = Object.entries(data);
  if (entries.length === 0 || !entries.every(([, value]) => isRecord(value))) return undefined;
  return entries.map(([id, value]) => ({ id, ...(value as Record<string, unknown>) }));
}

/**
 * The `human` view of a result: a table of `columns` (or `id`/`name`/`type`)
 * for a list or an `{ items }` page, otherwise a flattened key/value list.
 * With `columns`, a collection keyed by id is a list too.
 */
export function renderHuman(
  data: unknown,
  options: { columns?: string[]; color: boolean },
): string[] {
  const { color } = options;
  if (!Array.isArray(data) && !isRecord(data)) return [scalar(data)];
  const page = isRecord(data) && Array.isArray(data.items);
  const rows = Array.isArray(data)
    ? data
    : page
      ? (data.items as unknown[])
      : options.columns
        ? keyedRows(data)
        : undefined;
  if (!rows) return keyValues(data, color);

  const columns =
    options.columns ??
    DEFAULT_COLUMNS.filter((column) => rows.some((row) => valueAt(row, column) !== undefined));
  const lines =
    columns.length > 0
      ? table(rows, columns, color)
      : rows.flatMap((row, index) => [...(index > 0 ? [""] : []), ...keyValues(row, color)]);
  if (page) {
    const { items: _, ...rest } = data as Record<string, unknown>;
    if (Object.keys(rest).length > 0)
      lines.push("", ...keyValues(rest, color).map((l) => dim(l, color)));
  }
  return lines;
}

/** Writes a command's result to stdout, and nothing else. */
export function writeResult(
  runtime: CliRuntime,
  format: OutputFormat,
  data: unknown,
  options: { columns?: string[] } = {},
) {
  if (format === "json") {
    runtime.stdout.write(`${JSON.stringify(data ?? null, null, 2)}\n`);
    return;
  }
  if (data === undefined) return;
  const lines = renderHuman(data, { ...options, color: colorEnabled(runtime, "stdout") });
  runtime.stdout.write(`${lines.join("\n")}\n`);
}

/** Writes a failure to stderr: `{ "error": { kind, code, message, hint } }` in JSON. */
export function writeFailure(runtime: CliRuntime, format: OutputFormat, failure: Failure) {
  const { kind, code, message, hint, candidates } = failure;
  if (format === "json") {
    const error = { kind, code, message, hint, ...(candidates ? { candidates } : {}) };
    runtime.stderr.write(`${JSON.stringify({ error })}\n`);
    return;
  }
  const color = colorEnabled(runtime, "stderr");
  runtime.stderr.write(`${red("Error:", color)} ${message}\n`);
  if (hint) runtime.stderr.write(`${dim("Hint:", color)} ${hint}\n`);
  if (candidates) {
    const list = candidates.map(({ id, name }) => `${name} (${id})`).join(", ");
    runtime.stderr.write(`${dim("Candidates:", color)} ${list}\n`);
  }
}

/** `count` followed by `singular`, or by `plural` (`singular` + "s" by default). */
export function plural(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** A notice for the human (progress, confirmation), on stderr. */
export function writeNotice(runtime: CliRuntime, message: string) {
  runtime.stderr.write(`${message}\n`);
}

/** A warning for the human, on stderr, in yellow on a terminal. */
export function writeWarning(runtime: CliRuntime, message: string) {
  writeNotice(runtime, yellow(`Warning: ${message}`, colorEnabled(runtime, "stderr")));
}

type SchemaIssue = ResponseMismatch["issues"][number];

/**
 * Where a difference is in the response, in zod's notation (`1.state.bri`,
 * `alerts[0]`, `["a-b"]`), or `(root)` for the whole response.
 */
function issuePath(path: SchemaIssue["path"]) {
  return path.length > 0 ? toDotPath(path) : "(root)";
}

/**
 * The differences of a response with its schema, one per line: an unknown key
 * is located by its own path (`1.nwkaddress: Unrecognized key`).
 */
function describeIssues(issues: SchemaIssue[]): string[] {
  return issues.flatMap((issue) =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => `${issuePath([...issue.path, key])}: Unrecognized key`)
      : [`${issuePath(issue.path)}: ${issue.message}`],
  );
}

/**
 * The `onResponseMismatch` of a CLI client: one warning per response that does
 * not match its schema, with each difference when `verbose`.
 */
export function warnResponseMismatch(warn: (message: string) => void, verbose = false) {
  return ({ method, url, issues }: ResponseMismatch) => {
    const differences = describeIssues(issues);
    const summary = `the response of ${method} ${url} does not match its schema (${plural(differences.length, "difference")})`;
    warn(
      verbose
        ? `${summary}:\n${differences.map((line) => `  - ${line}`).join("\n")}`
        : `${summary}. Run with --verbose for the details.`,
    );
  };
}
