import fs from "node:fs/promises";
import path from "node:path";
import {
  uploadBundles,
  type GatewayBundleFile,
  type GatewayBundleUploadResult,
  type GatewayClient,
} from "@deconz-community/api-client/gateway";
import { Command } from "commander";
import { annotateCommand } from "../core/catalogue";
import { assertWritable, resolveOutputFormat, type CliContext } from "../core/context";
import { CliError, ExitCode, rethrowWithHints, type ErrorHints } from "../core/errors";
import { writeNotice, writeResult } from "../core/output";

/** What `gateway ddf upload` needs from the gateway group. */
export interface DdfUploadOptions {
  /** Opens the gateway client for this run: `-g`, the environment, then the default profile. */
  connect(command: Command): Promise<GatewayClient>;
  hints: ErrorHints;
}

async function readFile(cwd: string, file: string): Promise<GatewayBundleFile> {
  try {
    return { name: file, content: new Blob([await fs.readFile(path.resolve(cwd, file))]) };
  } catch (error) {
    throw new CliError({
      exitCode: ExitCode.failure,
      kind: "filesystem",
      code: "unreadable_file",
      message: `Cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`,
      hint: "Check the path; nothing was uploaded.",
    });
  }
}

function uploadFailure(results: GatewayBundleUploadResult[]): CliError | undefined {
  const failed = results.filter((result) => !result.success).length;
  if (failed === 0) return undefined;
  const partial = failed < results.length;
  return new CliError({
    exitCode: partial ? ExitCode.partial : ExitCode.failure,
    kind: "deconz",
    code: partial ? "upload_partial" : "upload_failed",
    message: `${failed} of ${results.length} bundle${results.length === 1 ? "" : "s"} not uploaded.`,
    hint: "Each file's error is in the results; the gateway refuses a file that is not a valid .ddb bundle with invalid_ddf_bundle.",
  });
}

/**
 * `gateway ddf upload <files…>`: sends `.ddb` bundles to the gateway, one
 * request per file, in place of the generated `ddf.uploadBundle` command,
 * which cannot take files.
 */
export function ddfUploadCommand(context: CliContext, options: DdfUploadOptions): Command {
  const command = new Command("upload")
    .description(
      "Upload .ddb bundles to the gateway, 512 kB at most each. Each file gets its own result.",
    )
    .argument("<files...>", "The .ddb files");
  command.addHelpText(
    "after",
    "\nExit codes: 0 when every file is uploaded, 6 when only some are, 1 when none is.\n\nExample:\n  ddf-tools gateway ddf upload plug.ddb sensor.ddb",
  );
  annotateCommand(command, { destructive: false });

  command.action(async (files: string[], _options, self: Command) => {
    await rethrowWithHints(options.hints, async () => {
      const { runtime } = context;
      const format = await resolveOutputFormat(context, self);
      assertWritable(self, runtime.env, "upload bundles to the gateway");
      const bundles = await Promise.all(files.map((file) => readFile(runtime.cwd, file)));
      const client = await options.connect(self);
      // One request per file.
      context.dry.final = bundles.length === 1;
      const { results } = await uploadBundles(client, bundles);
      if (format === "json") writeResult(runtime, "json", { results });
      else {
        for (const result of results) {
          if (result.success) runtime.stdout.write(`${result.file} uploaded: ${result.id}\n`);
          else
            writeNotice(
              runtime,
              `${result.file} failed: ${result.error.code} - ${result.error.message}`,
            );
        }
      }
      const failure = uploadFailure(results);
      if (failure) throw failure;
    });
  });
  return command;
}
