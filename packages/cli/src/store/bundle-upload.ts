import fs from "node:fs/promises";
import path from "node:path";
import type { StoreClient, StoreUploadState } from "@deconz-community/api-client/store";
import { Command, Option } from "commander";
import { annotateCommand } from "../core/catalogue";
import { assertWritable, resolveOutputFormat, type CliContext } from "../core/context";
import { CliError, ExitCode, rethrowWithHints, type ErrorHints } from "../core/errors";
import { writeNotice, writeResult } from "../core/output";
import { collectBundleFiles, publishBundles, type PublishResult } from "./publish";

const STATES = ["alpha", "beta", "stable"] as const satisfies StoreUploadState[];

/** What `store bundle upload` needs from the store group. */
export interface BundleUploadOptions {
  /** Opens the store client for this run: `-s`, `DDF_STORE_*`, then the saved account. */
  connect(command: Command): Promise<StoreClient>;
  hints: ErrorHints;
}

function writeHuman(context: CliContext, results: PublishResult[], state: StoreUploadState) {
  const { runtime } = context;
  for (const result of results) {
    if (result.success) runtime.stdout.write(`${result.file} uploaded (${state}): ${result.url}\n`);
    else
      writeNotice(runtime, `${result.file} failed: ${result.error.code} - ${result.error.message}`);
  }
}

/** 0 when every file is published, 6 for some, 1 for none. */
function failureOf(results: PublishResult[]): CliError | undefined {
  const failed = results.filter((result) => !result.success).length;
  if (failed === 0) return undefined;
  const partial = failed < results.length;
  return new CliError({
    exitCode: partial ? ExitCode.partial : ExitCode.failure,
    kind: "store",
    code: partial ? "upload_partial" : "upload_failed",
    message: `${failed} of ${results.length} bundle${results.length === 1 ? "" : "s"} not uploaded.`,
    hint: "Each file's error is in the results; a bundle already on the store fails with bundle_hash_already_exists.",
  });
}

/**
 * `store bundle upload <paths…>`: publishes `.ddb` files and the directories
 * that hold them, in place of the generated `bundle.upload` command, which
 * cannot take files.
 */
export function bundleUploadCommand(context: CliContext, options: BundleUploadOptions): Command {
  const command = new Command("upload")
    .description(
      "Upload .ddb bundles: files, and directories walked recursively. Each file gets its own result.",
    )
    .argument("<paths...>", "The .ddb files, or directories that contain some")
    .addOption(
      new Option(
        "--state <state>",
        "The bundle state to publish at; beta and stable require a contributor",
      )
        .choices(STATES)
        .default("alpha"),
    );
  command.addHelpText(
    "after",
    "\nExit codes: 0 when every file is uploaded, 6 when only some are, 1 when none is.\n\nExample:\n  ddf-tools store bundle upload dist/ --state beta",
  );
  annotateCommand(command, { destructive: false });

  command.action(async (paths: string[], _options, self: Command) => {
    await rethrowWithHints(options.hints, async () => {
      const { runtime } = context;
      const format = await resolveOutputFormat(context, self);
      assertWritable(self, runtime.env, "upload bundles to the store");
      const state = self.getOptionValue("state") as StoreUploadState;
      const files = await collectBundleFiles(paths, runtime.cwd);
      const client = await options.connect(self);
      const results = await publishBundles(
        client,
        files.map(({ file, path: absolute }) => ({
          file,
          name: path.basename(absolute),
          load: async () => new Blob([await fs.readFile(absolute)]),
        })),
        state,
      );
      if (format === "json") writeResult(runtime, "json", { results });
      else writeHuman(context, results, state);
      const failure = failureOf(results);
      if (failure) throw failure;
    });
  });
  return command;
}
