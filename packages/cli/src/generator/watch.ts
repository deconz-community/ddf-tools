import { Option, type Command } from "commander";
import { annotateOption } from "../core/catalogue";
import { CliError, ExitCode, usageError, type ErrorHints } from "../core/errors";
import type { CliRuntime } from "../core/runtime";
import { parseUntil, untilMet, type UntilCondition } from "./until";

/** One websocket message: a recognized event, or anything else as received. */
export type WatchMessage =
  | { valid: true; event: Record<string, unknown> }
  | { valid: false; raw: unknown };

/** The event kinds `--event` filters on. */
export const EVENT_KINDS = ["added", "changed", "deleted", "scene-called"] as const;

/** The first wait before reconnecting, and the longest one: each attempt doubles it. */
const BACKOFF_FIRST = 1000;
const BACKOFF_MAX = 30_000;

/** `500ms`, `60s`, `5m`, `1h`, or a bare number of seconds → milliseconds. */
export function parseDuration(value: string, flag: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(value.trim());
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[match?.[2] ?? "s"]!;
  const ms = match ? Number(match[1]) * unit : Number.NaN;
  if (!(ms > 0)) {
    throw usageError(
      `Invalid ${flag} "${value}".`,
      "Give a positive duration such as 500ms, 60s, 5m or 1h (a bare number is seconds).",
      "invalid_duration",
    );
  }
  return ms;
}

function parseCount(value: string): number {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1) {
    throw usageError(`Invalid --count "${value}".`, "Give a whole number of events, 1 or more.");
  }
  return count;
}

function parseKinds(value: string): Set<string> {
  const kinds = value
    .split(",")
    .map((kind) => kind.trim())
    .filter(Boolean);
  const unknown = kinds.filter((kind) => !(EVENT_KINDS as readonly string[]).includes(kind));
  if (kinds.length === 0 || unknown.length > 0) {
    throw usageError(
      `Invalid --event "${value}".`,
      `Give a comma-separated list of: ${EVENT_KINDS.join(", ")}.`,
      "invalid_event",
    );
  }
  return new Set(kinds);
}

/** `--websocket-url`, on the watch commands. */
export function websocketUrlOption() {
  return new Option(
    "--websocket-url <url>",
    "The gateway's websocket (default: DDF_GATEWAY_WEBSOCKET_URL, then the profile, then deduced from the gateway's URL and configuration)",
  );
}

/** The options every watch command takes, beside its targets. */
export function addWatchOptions(command: Command): Command {
  const event = new Option(
    "--event <kinds>",
    `Only these events, comma-separated: ${EVENT_KINDS.join(", ")}`,
  );
  const timeout = new Option(
    "--timeout <duration>",
    "Stop after this long, with exit code 0 (500ms, 60s, 5m, 1h; a bare number is seconds)",
  );
  const count = new Option("--count <n>", "Stop after n events, with exit code 0");
  annotateOption(count, { type: "number" });
  const until = new Option(
    "--until <expr>",
    "Stop at the first event that meets path[operator value] (state.buttonevent=1002|2002), with exit code 0; exit code 7 when --timeout or --count comes first. Repeat it to require several conditions",
  ).argParser((value: string, previous: string[] | undefined) => [...(previous ?? []), value]);
  annotateOption(until, { type: "string", repeatable: true });
  return command
    .addOption(event)
    .addOption(timeout)
    .addOption(count)
    .addOption(until)
    .addOption(
      new Option(
        "--reconnect",
        "Reconnect when the websocket closes, with backoff, and print a new snapshot marked resync",
      ),
    )
    .addOption(websocketUrlOption());
}

/** The watch options given on the command line, checked before anything connects. */
export interface WatchSettings {
  kinds: Set<string> | undefined;
  timeout: number | undefined;
  count: number | undefined;
  /** The `--until` conditions, all required on the same event; `undefined` without `--until`. */
  until: UntilCondition[] | undefined;
  reconnect: boolean;
}

export function watchSettings(command: Command): WatchSettings {
  const value = (key: string) => command.getOptionValue(key) as string | undefined;
  const event = value("event");
  const timeout = value("timeout");
  const count = value("count");
  const until = command.getOptionValue("until") as string[] | undefined;
  return {
    kinds: event === undefined ? undefined : parseKinds(event),
    timeout: timeout === undefined ? undefined : parseDuration(timeout, "--timeout"),
    count: count === undefined ? undefined : parseCount(count),
    until: until?.map(parseUntil),
    reconnect: command.getOptionValue("reconnect") === true,
  };
}

/** Writes one NDJSON line. */
export function writeLine(runtime: CliRuntime, data: unknown) {
  runtime.stdout.write(`${JSON.stringify(data)}\n`);
}

/** `12:03:41`, local time. */
export function clockTime(date: Date) {
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

const CONNECTION_HINT =
  "Check the gateway's websocket port, or give the websocket's URL with --websocket-url (or DDF_GATEWAY_WEBSOCKET_URL).";

function connectionFailed(error: unknown): CliError {
  return new CliError({
    exitCode: ExitCode.network,
    kind: "network",
    code: "websocket_failed",
    message: `Cannot connect to the gateway's websocket: ${error instanceof Error ? error.message : String(error)}`,
    hint: CONNECTION_HINT,
  });
}

function dropped(): CliError {
  return new CliError({
    exitCode: ExitCode.network,
    kind: "network",
    code: "websocket_closed",
    message: "The gateway closed the websocket: events may have been lost.",
    hint: "Run the command again to resume watching (it prints a fresh snapshot), or add --reconnect.",
  });
}

function untilNotMet(conditions: UntilCondition[], resynced: boolean): CliError {
  const expressions = conditions.map((condition) => condition.source).join(" and ");
  return new CliError({
    exitCode: ExitCode.untilNotMet,
    kind: "until-not-met",
    code: "until_not_met",
    message: `The watch stopped before an event met --until ${expressions}.`,
    hint:
      "Run it again with a longer --timeout (or a larger --count), and check that the physical action really happened." +
      (resynced
        ? " The websocket was reconnected meanwhile: a matching event may have been lost during the outage."
        : ""),
  });
}

function isWebsocketSetupError(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    code === "websocket_failed" ||
    code === "websocket_unavailable" ||
    code === "missing_websocket_port"
  );
}

/** `promise`, or earlier when `signal` aborts. */
function untilStopped(promise: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      signal.removeEventListener("abort", done);
      resolve();
    };
    signal.addEventListener("abort", done, { once: true });
    promise.then(done, reject);
  });
}

export interface WatchLoop {
  runtime: CliRuntime;
  settings: WatchSettings;
  hints?: ErrorHints;
  /** Opens the websocket; `signal` closes it. */
  events(signal: AbortSignal): AsyncIterable<WatchMessage>;
  /** Called once the websocket is opening, before any message: reads and prints the snapshot. */
  connected(resync: boolean): Promise<void>;
  /**
   * Handles one message. When it printed an event, which `--count` counts,
   * returns what `--until` tests (the event as received); otherwise `false`.
   */
  message(message: WatchMessage): { event: unknown } | false;
}

/**
 * Runs a watch until `--timeout`, `--count` or Ctrl-C (resolves: exit code 0),
 * or until the websocket closes (throws exit code 5, unless `--reconnect`).
 * With `--until`, it resolves at the first event that meets the conditions,
 * and throws exit code 7 when `--timeout` or `--count` comes first.
 */
export async function runWatch(loop: WatchLoop): Promise<void> {
  const { runtime, settings } = loop;
  const stop = new AbortController();
  /** Whether `--timeout` or `--count` stopped the watch, rather than Ctrl-C or `--until`. */
  let bounded = false;
  const reachBound = () => {
    if (!stop.signal.aborted) bounded = true;
    stop.abort();
  };
  const cancelTimer =
    settings.timeout === undefined ? undefined : runtime.setTimer(settings.timeout, reachBound);
  const stopListening = runtime.onInterrupt(() => stop.abort());
  let printed = 0;
  let attempt = 0;
  let first = true;
  try {
    while (!stop.signal.aborted) {
      const connection = new AbortController();
      const close = () => connection.abort();
      stop.signal.addEventListener("abort", close, { once: true });
      let delivered = false;
      try {
        const iterator = loop.events(connection.signal)[Symbol.asyncIterator]();
        // Opens the websocket before the snapshot is read: no event falls in between.
        let pending = iterator.next();
        pending.catch(() => {});
        await loop.connected(!first);
        while (true) {
          const next = await pending;
          if (next.done) break;
          delivered = true;
          const shown = loop.message(next.value);
          if (shown) {
            printed++;
            if (settings.until && untilMet(settings.until, shown.event)) stop.abort();
            else if (settings.count !== undefined && printed >= settings.count) reachBound();
          }
          if (stop.signal.aborted) break;
          pending = iterator.next();
          pending.catch(() => {});
        }
      } catch (error) {
        if (stop.signal.aborted) break;
        if (first || !settings.reconnect) {
          if (isWebsocketSetupError(error)) throw connectionFailed(error);
          throw error;
        }
      } finally {
        stop.signal.removeEventListener("abort", close);
        connection.abort();
      }
      if (stop.signal.aborted) break;
      if (!settings.reconnect) throw dropped();
      if (delivered) attempt = 0;
      first = false;
      await untilStopped(
        runtime.sleep(Math.min(BACKOFF_FIRST * 2 ** attempt++, BACKOFF_MAX)),
        stop.signal,
      );
    }
    if (bounded && settings.until) throw untilNotMet(settings.until, !first);
  } finally {
    cancelTimer?.();
    stopListening();
  }
}
