import process from "node:process";
import { createInterface } from "node:readline/promises";
import { usageError } from "./errors";

/** Reads one line in raw mode without echoing it. Ctrl-C cancels. */
function readHidden(message: string): Promise<string> {
  const { stdin, stderr } = process;
  stderr.write(message);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write("\n");
    };
    function onData(chunk: string) {
      for (const char of chunk) {
        if (char === "\r" || char === "\n" || char === "\u0004") {
          finish();
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          finish();
          reject(usageError("Cancelled.", undefined, "cancelled"));
          return;
        }
        if (char === "\u007F" || char === "\b") value = value.slice(0, -1);
        else if (char >= " ") value += char;
      }
    }
    stdin.on("data", onData);
  });
}

/**
 * Asks a question on stderr and reads the answer from stdin. With `secret`,
 * what the human types is not echoed.
 */
export async function terminalPrompt(
  message: string,
  options: { secret?: boolean } = {},
): Promise<string> {
  if (options.secret) return readHidden(message);
  const lines = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  try {
    return await lines.question(message);
  } finally {
    lines.close();
  }
}
