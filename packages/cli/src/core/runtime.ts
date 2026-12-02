import os from "node:os";
import process from "node:process";
import { usageError } from "./errors";
import { terminalPrompt } from "./prompt";

export interface OutputStream {
  write(chunk: string | Uint8Array): unknown;
}

/** Asks the human one question on the terminal; `secret` hides what they type. */
export type Prompt = (message: string, options?: { secret?: boolean }) => Promise<string>;

/**
 * Everything the CLI takes from the outside world. `index.ts` passes the real
 * process; tests pass their own, so no test touches the network, the terminal
 * or the user's config.
 */
export interface CliRuntime {
  fetch: typeof globalThis.fetch;
  env: Record<string, string | undefined>;
  stdin: AsyncIterable<string | Uint8Array>;
  stdout: OutputStream;
  stderr: OutputStream;
  isTTY: { stdin: boolean; stdout: boolean; stderr: boolean };
  /** `process.platform`, to place the config directory. */
  platform: NodeJS.Platform;
  /** The user's home directory, to place the config directory. */
  homedir: string;
  /** The machine's name, to name the store tokens it creates. */
  hostname: string;
  /** The working directory, where downloads go by default. */
  cwd: string;
  /** Only called when stdin and stderr are terminals. */
  prompt: Prompt;
}

export function processRuntime(): CliRuntime {
  return {
    fetch: globalThis.fetch,
    env: process.env,
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    isTTY: {
      stdin: process.stdin.isTTY === true,
      stdout: process.stdout.isTTY === true,
      stderr: process.stderr.isTTY === true,
    },
    platform: process.platform,
    homedir: os.homedir(),
    hostname: os.hostname(),
    cwd: process.cwd(),
    prompt: terminalPrompt,
  };
}

/** Whether a stream may carry ANSI colors: a terminal, and `NO_COLOR` unset or empty. */
export function colorEnabled(runtime: CliRuntime, stream: "stdout" | "stderr"): boolean {
  return runtime.isTTY[stream] && !runtime.env.NO_COLOR;
}

export async function readAll(stream: AsyncIterable<string | Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** Whether the CLI can ask the human a question: stdin and stderr are terminals. */
export function canPrompt(runtime: CliRuntime): boolean {
  return runtime.isTTY.stdin && runtime.isTTY.stderr;
}

/**
 * Reads a secret piped on stdin for `flag` (`--token-stdin`…), without its
 * surrounding whitespace. Nothing on stdin is a usage error.
 */
export async function readStdinSecret(runtime: CliRuntime, flag: string): Promise<string> {
  const value = (await readAll(runtime.stdin)).trim();
  if (!value) {
    throw usageError(
      `${flag} read nothing from stdin.`,
      `Pipe the value in: … | ddf-tools … ${flag}`,
      "empty_secret",
    );
  }
  return value;
}
