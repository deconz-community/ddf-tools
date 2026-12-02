import fs from "node:fs/promises";
import path from "node:path";
import type { OutputFormat } from "../core/config";
import { usageError } from "../core/errors";
import { writeResult } from "../core/output";
import type { CliRuntime } from "../core/runtime";

/** Refuses `--out-file -` when stdout is a terminal: raw bytes would garble it. */
export function assertBinaryDestination(runtime: CliRuntime, outFile: string | undefined) {
  if (outFile === "-" && runtime.isTTY.stdout) {
    throw usageError(
      "Refusing to write a binary file to the terminal.",
      "Redirect stdout (> file.ddb or | command), or give --out-file <path>.",
      "binary_to_terminal",
    );
  }
}

/** The server's file name, kept to its last path segment. */
function serverName(file: Blob): string | undefined {
  if (!(file instanceof File)) return undefined;
  const name = path.basename(file.name);
  return name && name !== "." && name !== ".." ? name : undefined;
}

/**
 * Saves a downloaded file: to `--out-file <path>`, to stdout with `-`, or by
 * default under the server's name (else `fallbackName`) in the working
 * directory. Reports `{ path, bytes }`, except on stdout.
 */
export async function saveDownload(
  runtime: CliRuntime,
  format: OutputFormat,
  file: Blob,
  options: { outFile?: string; fallbackName: string },
) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (options.outFile === "-") {
    assertBinaryDestination(runtime, "-");
    runtime.stdout.write(bytes);
    return;
  }
  const target = path.resolve(
    runtime.cwd,
    options.outFile ?? serverName(file) ?? options.fallbackName,
  );
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
  writeResult(runtime, format, { path: target, bytes: bytes.length });
}
