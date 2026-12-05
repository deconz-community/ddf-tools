import { ApiError } from "@deconz-community/api-client/store";
import { CommanderError } from "commander";

/** The exit codes of every `ddf-tools` command. */
export const ExitCode = {
  success: 0,
  failure: 1,
  usage: 2,
  auth: 3,
  notFound: 4,
  network: 5,
  partial: 6,
  /** `watch --until`: `--timeout` or `--count` came before the condition. */
  untilNotMet: 7,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

/**
 * Where a failure comes from: the `ApiError` kinds, plus the CLI's own
 * - `usage`: bad arguments or flags;
 * - `policy`: refused by `--read-only`;
 * - `auth`: no credentials where some are needed;
 * - `config`: the config file cannot be read or written;
 * - `validation`: local files are not valid DDFs (`validate`, `bulk uuid`);
 * - `until-not-met`: a `watch --until` stopped before its condition was met;
 * - `filesystem`: a local file cannot be read, built or written;
 * - `internal`: anything unexpected.
 */
export type FailureKind =
  | ApiError["kind"]
  | "usage"
  | "policy"
  | "auth"
  | "config"
  | "validation"
  | "until-not-met"
  | "filesystem"
  | "internal";

/** What a failed command reports, on stderr and through its exit code. */
export interface Failure {
  exitCode: ExitCodeValue;
  kind: FailureKind;
  /** A stable machine-readable code (`bundle_not_found`, `read_only`…), or `null`. */
  code: string | null;
  message: string;
  /** A concrete next action, or `null`. */
  hint: string | null;
  /** What an ambiguous name could designate, so the caller can pick one. */
  candidates?: Array<{ id: string; name: string }>;
}

/** A failure raised by the CLI itself, with its exit code and hint. */
export class CliError extends Error {
  override readonly name = "CliError";
  readonly exitCode: ExitCodeValue;
  readonly kind: FailureKind;
  readonly code: string | null;
  readonly hint: string | null;
  readonly candidates: Failure["candidates"];

  constructor(init: {
    exitCode: ExitCodeValue;
    kind: FailureKind;
    code?: string;
    message: string;
    hint?: string;
    candidates?: Failure["candidates"];
  }) {
    super(init.message);
    this.exitCode = init.exitCode;
    this.kind = init.kind;
    this.code = init.code ?? null;
    this.hint = init.hint ?? null;
    if (init.candidates) this.candidates = init.candidates;
  }
}

export function usageError(message: string, hint?: string, code = "invalid_usage") {
  return new CliError({ exitCode: ExitCode.usage, kind: "usage", code, message, hint });
}
/** Hints that depend on the API a command talks to. */
export interface ErrorHints {
  /** After a 401 or 403. */
  auth?: string;
  /** After a network failure or timeout. */
  network?: string;
}

// `unauthorized_user` and `resource_not_available`: a gateway's codes, also sent with a 200 status in hue mode.
const AUTH_CODES = new Set([
  "unauthenticated",
  "invalid_api_token",
  "token_revoked",
  "unauthorized_user",
]);
const NOT_FOUND_CODES = new Set(["resource_not_available"]);
const VALIDATION_CODES = new Set(["validation_error", "invalid_request", "invalid_params"]);

function fromApiError(error: ApiError, hints: ErrorHints): Failure {
  const base = { kind: error.kind, code: error.code ?? null, message: error.message };
  if (error.kind === "network") {
    return {
      ...base,
      exitCode: ExitCode.network,
      hint: hints.network ?? "Check the URL and your network connection, then retry.",
    };
  }
  if (error.partial !== undefined) {
    return {
      ...base,
      exitCode: ExitCode.partial,
      hint: `Only part of the change was applied: ${JSON.stringify(error.partial)}. Fix or drop the refused field, then retry.`,
    };
  }
  if (error.status === 401 || error.status === 403 || AUTH_CODES.has(error.code ?? "")) {
    return {
      ...base,
      exitCode: ExitCode.auth,
      hint: hints.auth ?? "Check your credentials.",
    };
  }
  if (error.status === 404 || NOT_FOUND_CODES.has(error.code ?? "")) {
    return { ...base, exitCode: ExitCode.notFound, hint: "Check the id or the path." };
  }
  if (VALIDATION_CODES.has(error.code ?? "")) {
    return {
      ...base,
      exitCode: ExitCode.usage,
      hint: "Run the command with --help to see the expected parameters.",
    };
  }
  return { ...base, exitCode: ExitCode.failure, hint: null };
}

function fromCommanderError(error: CommanderError): Failure {
  if (error.code === "commander.help") {
    return {
      exitCode: ExitCode.usage,
      kind: "usage",
      code: "missing_subcommand",
      message: "This command needs a subcommand.",
      hint: "Run it with --help to list its subcommands.",
    };
  }
  return {
    exitCode: ExitCode.usage,
    kind: "usage",
    code: error.code,
    message: error.message.replace(/^error: /, ""),
    hint: "Run the command with --help to see its arguments and options.",
  };
}

/** Turns anything a command throws into the failure it reports. */
export function toFailure(error: unknown, hints: ErrorHints = {}): Failure {
  if (error instanceof CliError) {
    return {
      exitCode: error.exitCode,
      kind: error.kind,
      code: error.code,
      message: error.message,
      hint: error.hint,
      ...(error.candidates ? { candidates: error.candidates } : {}),
    };
  }
  if (error instanceof ApiError) return fromApiError(error, hints);
  if (error instanceof CommanderError) return fromCommanderError(error);
  return {
    exitCode: ExitCode.failure,
    kind: "internal",
    code: null,
    message: error instanceof Error ? error.message : String(error),
    hint: null,
  };
}

/** The `CliError` that reports `failure` as it is. */
export function failureError(failure: Failure): CliError {
  return new CliError({
    exitCode: failure.exitCode,
    kind: failure.kind,
    code: failure.code ?? undefined,
    message: failure.message,
    hint: failure.hint ?? undefined,
    candidates: failure.candidates,
  });
}

/**
 * Runs a command body and rethrows any failure as a `CliError` that carries
 * `hints`, so the program reports it with the right exit code and next action.
 */
export async function rethrowWithHints(hints: ErrorHints | undefined, run: () => Promise<void>) {
  try {
    await run();
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw failureError(toFailure(error, hints));
  }
}
