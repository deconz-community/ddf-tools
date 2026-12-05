import ora, { type Ora } from "ora";
import type { OutputFormat } from "./config";
import { colorEnabled, type CliRuntime } from "./runtime";

/**
 * What a long command tells the human while it works, always on stderr.
 *
 * - On a terminal, in `human`: an animated spinner, and a line per outcome.
 * - Off a terminal, in `human`: only the outcome lines (no spinner frames, no
 *   progress counters), without colors.
 * - In `json`: nothing, since the result on stdout carries everything.
 */
export interface Progress {
  /** Shows `text` as the current step. */
  start(text: string): void;
  succeed(text: string): void;
  fail(text: string): void;
  info(text: string): void;
  warn(text: string): void;
  /** Clears the spinner, so a command can write its result. */
  stop(): void;
}

const paint = (code: number, reset: number) => (text: string, color: boolean) =>
  color ? `\u001B[${code}m${text}\u001B[${reset}m` : text;
const green = paint(32, 39);
const red = paint(31, 39);
const blue = paint(34, 39);
const yellow = paint(33, 39);

const silent: Progress = {
  start() {},
  succeed() {},
  fail() {},
  info() {},
  warn() {},
  stop() {},
};

export function createProgress(runtime: CliRuntime, format: OutputFormat): Progress {
  if (format === "json") return silent;
  const color = colorEnabled(runtime, "stderr");
  const symbols = {
    succeed: green("✔", color),
    fail: red("✖", color),
    info: blue("ℹ", color),
    warn: yellow("⚠", color),
  };

  if (!runtime.isTTY.stderr) {
    const line = (symbol: string) => (text: string) =>
      void runtime.stderr.write(`${symbol} ${text}\n`);
    return {
      start() {},
      succeed: line(symbols.succeed),
      fail: line(symbols.fail),
      info: line(symbols.info),
      warn: line(symbols.warn),
      stop() {},
    };
  }

  let spinner: Ora | undefined;
  const persist = (symbol: string) => (text: string) => {
    const running = spinner?.isSpinning ? spinner.text : undefined;
    if (spinner) spinner.stopAndPersist({ symbol, text });
    else runtime.stderr.write(`${symbol} ${text}\n`);
    // A line written during a step keeps that step's spinner going.
    if (running !== undefined) spinner!.start(running);
  };
  return {
    start(text) {
      spinner ??= ora({
        stream: runtime.stderr as NodeJS.WritableStream,
        isEnabled: true,
        color: color ? "cyan" : false,
        discardStdin: false,
      });
      spinner.start(text);
    },
    succeed(text) {
      spinner?.stop();
      persist(symbols.succeed)(text);
    },
    fail(text) {
      spinner?.stop();
      persist(symbols.fail)(text);
    },
    info: persist(symbols.info),
    warn: persist(symbols.warn),
    stop() {
      spinner?.stop();
    },
  };
}
