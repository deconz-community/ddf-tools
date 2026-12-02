import type { Command } from "@commander-js/extra-typings";
import type { Command as UntypedCommand } from "commander";
import process from "node:process";
import fs from "node:fs/promises";
import { program } from "@commander-js/extra-typings";
import { setJSONUuid } from "@deconz-community/ddf-bundler";
import { createStoreClient, uuid } from "@deconz-community/api-client/store";
import glob from "fast-glob";
import { z } from "zod";
import type { ConfigFile } from "./core/config";
import { assertWritable } from "./core/context";
import { readStoreAccounts } from "./store/accounts";
import { resolveStoreTarget } from "./store/target";
import { DEFAULT_STORE_URL } from "./store/url";

export interface BulkCommandDependencies {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  /** Where saved store accounts are read from; none without it. */
  config?: ConfigFile;
}

export function bulkCommand(root: Command = program, dependencies: BulkCommandDependencies = {}) {
  const bulk = root.command("bulk").description("Bulk operations on DDF files.");

  bulkUUIDCommand(bulk, dependencies);
}

export function bulkUUIDCommand(command: Command, dependencies: BulkCommandDependencies = {}) {
  command
    .command("uuid")
    .description("Add missing UUID on DDF file.")
    .argument("<path>", "Source DDF file / directory")
    .option(
      "-s, --store-url <url>",
      `The store that generates the UUIDs (default: DDF_STORE_URL, then the default store account, then ${DEFAULT_STORE_URL})`,
    )
    .option(
      "--store-token <token>",
      "Authentication token (default: DDF_STORE_TOKEN, then the saved store account)",
    )
    .option("--read-only", "Refuse every remote write (also DDF_READ_ONLY=1)")
    .action(async (input, options, self) => {
      const env = dependencies.env ?? process.env;
      // UUIDs are reserved on the store, which is a remote write.
      assertWritable(self as unknown as UntypedCommand, env, "reserve DDF UUIDs on the store");
      const { url: storeUrl, token: storeToken } = resolveStoreTarget({
        url: options.storeUrl,
        token: options.storeToken,
        env,
        accounts: await readStoreAccounts(dependencies.config),
      });

      // #region Validate options
      if (!storeToken) {
        console.error(
          "No store token: sign in with `ddf-tools auth login --store`, or set DDF_STORE_TOKEN.",
        );
        return;
      }

      // Generate input file list
      const inputFiles: string[] = [];
      {
        const inputStat = await fs.stat(input);
        if (inputStat.isFile()) {
          inputFiles.push(input);
        } else if (inputStat.isDirectory()) {
          inputFiles.push(...(await glob(`${input}/**/*.json`)));
        } else {
          console.warn("Input must be a file or directory");
          return;
        }
      }

      const minimumSchema = z.object({
        schema: z.string(),
        uuid: z.string().optional(),
      });

      const filesToEdit = (
        await Promise.all(
          inputFiles.map(async (inputFile) => {
            const content = await fs.readFile(inputFile, "utf-8");
            const data = (() => {
              try {
                return minimumSchema.parse(JSON.parse(content));
              } catch {
                console.error(`Invalid DDF file at ${inputFile}`);
                return undefined;
              }
            })();

            if (!data) return;

            if (data.schema !== "devcap1.schema.json") {
              console.log(`Skip file with invalid schema (${data.schema}) at ${inputFile}`);
              return;
            }

            if (data.uuid) {
              console.log(`Skip file with existing UUID (${data.uuid}) at ${inputFile}`);
              return;
            }

            return [inputFile, content];
          }),
        )
      ).filter((data): data is [string, string] => data !== undefined);

      // console.log({ filesToEdit })

      if (filesToEdit.length === 0) {
        console.log("No files to edit.");
        return;
      }

      if (filesToEdit.length > 100) {
        console.error("Too many files to edit. Please limit to 100 files.");
        return;
      }

      const client = createStoreClient({
        baseUrl: storeUrl,
        token: storeToken,
        fetch: dependencies.fetch,
      });
      const newUUIDs = await client.request(uuid.generate, { count: filesToEdit.length });

      await Promise.all(
        filesToEdit.map(async ([inputFile, content], index) => {
          const updated = setJSONUuid(content, newUUIDs.uuids[index]);
          // Write the file back
          await fs.writeFile(inputFile, updated);
        }),
      );

      console.log(`${filesToEdit.length} files updated`);
    });
}
