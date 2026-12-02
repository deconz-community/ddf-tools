import os from "node:os";
import process from "node:process";

export interface OutputStream {
  write(chunk: string): unknown;
}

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
