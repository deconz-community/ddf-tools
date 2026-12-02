import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { Command, program } from "@commander-js/extra-typings";
import {
  bundle,
  createStoreClient,
  uploadBundles,
  type StoreUploadState,
} from "@deconz-community/api-client/store";
import type { Command as BaseCommand } from "commander";
import glob from "fast-glob";
import { addReadOnlyOption, assertWritable } from "./core/context";
import type { ConfigFile } from "./core/config";
import { CliError, ExitCode } from "./core/errors";
import { readStoreAccounts } from "./store/accounts";
import { resolveStoreTarget } from "./store/target";
import { DEFAULT_STORE_URL } from "./store/url";

const uploadBatchSize = 100;

export interface UploadCommandDependencies {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  /** Where saved store accounts are read from; none without it. */
  config?: ConfigFile;
  readFile?: (path: string) => Promise<Uint8Array>;
  out?: (message: string) => void;
  error?: (message: string) => void;
}

interface UploadOptions {
  storeUrl?: string;
  storeToken?: string;
  state: StoreUploadState;
}

export async function uploadBundlePaths(
  input: string,
  options: UploadOptions,
  recursive = false,
  dependencies: UploadCommandDependencies = {},
) {
  const out = dependencies.out ?? console.log;
  const reportError = dependencies.error ?? console.error;
  let files: string[];
  try {
    const stat = await fs.stat(input);
    if (stat.isFile()) files = [input];
    else if (stat.isDirectory() && recursive) {
      files = await glob("**/*.ddb", {
        cwd: input,
        absolute: true,
        caseSensitiveMatch: false,
      });
    } else {
      reportError(
        recursive ? "Input must be a DDB file or directory." : "Input must be a DDB file.",
      );
      return { uploaded: 0, failed: 1 };
    }
  } catch {
    reportError(`Input does not exist: ${input}`);
    return { uploaded: 0, failed: 1 };
  }

  files.sort((left, right) => left.localeCompare(right));
  if (files.length === 0) {
    reportError(`No DDB files found in ${input}.`);
    return { uploaded: 0, failed: 1 };
  }

  const target = resolveStoreTarget({
    url: options.storeUrl,
    token: options.storeToken,
    env: dependencies.env ?? process.env,
    accounts: await readStoreAccounts(dependencies.config),
  });
  const client = createStoreClient({
    baseUrl: target.url,
    token: target.token,
    fetch: dependencies.fetch,
  });
  let uploaded = 0;
  let failed = 0;
  for (let offset = 0; offset < files.length; offset += uploadBatchSize) {
    const batch = files.slice(offset, offset + uploadBatchSize);
    const uploadable: Array<{ name: string; content: Blob }> = [];
    for (const filePath of batch) {
      try {
        uploadable.push({
          name: path.basename(filePath),
          content: new Blob([await (dependencies.readFile ?? fs.readFile)(filePath)]),
        });
      } catch (error) {
        failed++;
        reportError(
          `${path.basename(filePath)} failed to read: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (uploadable.length === 0) continue;

    try {
      const result = await uploadBundles(client, uploadable, options.state);
      for (const file of result.results) {
        if (file.success) {
          uploaded++;
          const downloadUrl = client.url(bundle.download, { id: file.id });
          out(`${file.file} uploaded successfully (${options.state}): ${downloadUrl}`);
        } else {
          failed++;
          reportError(`${file.file} failed to upload: ${file.error.code} - ${file.error.message}`);
        }
      }
    } catch (error) {
      failed += uploadable.length;
      reportError(
        `Upload request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { uploaded, failed };
}

function addUploadOptions(command: Command) {
  addReadOnlyOption(command as unknown as BaseCommand);
  return command
    .argument("<path>", "DDB bundle file or directory")
    .option(
      "--store-url <url>",
      `Store API URL (default: DDF_STORE_URL, then the default store account, then ${DEFAULT_STORE_URL})`,
    )
    .option(
      "--store-token <token>",
      "Store token (default: DDF_STORE_TOKEN, then the saved store account)",
    )
    .option("--state <state>", "Upload state (alpha, beta, stable)", "alpha");
}

export function registerUploadCommands(
  root: Command = program,
  dependencies: UploadCommandDependencies = {},
) {
  const upload = async (
    input: string,
    options: Omit<UploadOptions, "state"> & { state: string },
    recursive: boolean,
    command: unknown,
  ) => {
    assertWritable(command as BaseCommand, dependencies.env ?? process.env, "upload bundles");
    const result = await uploadBundlePaths(
      input,
      { ...options, state: options.state as StoreUploadState },
      recursive,
      dependencies,
    );
    if (result.failed > 0) {
      throw new CliError({
        exitCode: ExitCode.failure,
        kind: "store",
        code: "upload_failed",
        message: `${result.failed} bundle${result.failed > 1 ? "s" : ""} not uploaded (${result.uploaded} uploaded).`,
        hint: "See the messages above for each file.",
      });
    }
  };

  const single = new Command("upload");
  addUploadOptions(single)
    .description("Upload one DDB bundle.")
    .action((input, options, command) => upload(input, options, false, command));
  root.addCommand(single);

  let bulk = root.commands.find((command) => command.name() === "bulk") as Command | undefined;
  if (!bulk) {
    bulk = new Command("bulk");
    bulk.description("Bulk operations on DDF files.");
    root.addCommand(bulk);
  }
  const bulkUpload = new Command("upload");
  addUploadOptions(bulkUpload)
    .description("Upload DDB bundles from a file or directory.")
    .action((input, options, command) => upload(input, options, true, command));
  bulk.addCommand(bulkUpload);
}
