import fs from "node:fs/promises";
import path from "node:path";
import { setJSONUuid } from "@deconz-community/ddf-bundler";
import { createStoreClient, uuid } from "@deconz-community/api-client/store";
import { Command } from "commander";
import glob from "fast-glob";
import { z } from "zod";
import {
  addOutputOptions,
  addReadOnlyOption,
  assertWritable,
  resolveOutputFormat,
  type CliContext,
} from "./core/context";
import { CliError, ExitCode, rethrowWithHints, usageError } from "./core/errors";
import { plural, writeNotice, writeResult } from "./core/output";
import { readStoreAccounts } from "./store/accounts";
import { STORE_HINTS } from "./store/group";
import { resolveStoreTarget } from "./store/target";
import { DEFAULT_STORE_URL } from "./store/url";

/** The store reserves at most this many UUIDs per call. */
const MAX_FILES = 100;

/** What `bulk uuid --json` prints. */
export interface BulkUuidResult {
  updated: Array<{ file: string; uuid: string }>;
  skipped: Array<{ file: string; reason: "has_uuid" | "not_a_ddf" }>;
  invalid: Array<{ file: string; message: string }>;
}

const SKIP_REASONS = {
  has_uuid: "it already has a UUID",
  not_a_ddf: "it is not a DDF (devcap1.schema.json)",
} as const;

const minimumSchema = z.object({ schema: z.string(), uuid: z.string().optional() });

/** `input` itself when it is a file, else the `.json` files under it, sorted. */
async function findInputFiles(input: string, cwd: string): Promise<string[]> {
  const stat = await fs.stat(path.resolve(cwd, input)).catch(() => undefined);
  if (!stat) {
    throw usageError(
      `No such file or directory: ${input}.`,
      "Give a DDF file or a directory that holds DDFs.",
      "path_not_found",
    );
  }
  if (!stat.isDirectory()) return [input];
  const files = await glob("**/*.json", { cwd: path.resolve(cwd, input) });
  return files.sort().map((file) => path.join(input, file));
}

export function bulkCommand(context: CliContext): Command {
  const bulk = new Command("bulk").description("Bulk operations on DDF files.");
  addOutputOptions(bulk);
  bulk.addCommand(bulkUuidCommand(context));
  return bulk;
}

export function bulkUuidCommand(context: CliContext): Command {
  const command = new Command("uuid")
    .description("Add missing UUID on DDF file.")
    .argument("<path>", "Source DDF file / directory")
    .option(
      "-s, --store-url <url>",
      `The store that generates the UUIDs (default: DDF_STORE_URL, then the default store account, then ${DEFAULT_STORE_URL})`,
    )
    .option(
      "--store-token <token>",
      "Store token (default: DDF_STORE_TOKEN, then the saved store account)",
    );
  addReadOnlyOption(command);
  addOutputOptions(command);
  command.addHelpText(
    "after",
    [
      "",
      `Exit codes: 0 when every DDF without a UUID gets one (or none lacks one); 6 when some`,
      "files are not valid JSON and the others are updated; 1 when every file to edit is invalid;",
      `2 for a missing path or more than ${MAX_FILES} files to edit; 3, 4 or 5 when the store refuses`,
      "the call, cannot find it, or cannot be reached.",
      "",
      "--json prints { updated: [{ file, uuid }], skipped: [{ file, reason }], invalid: [{ file, message }] }.",
    ].join("\n"),
  );

  command.action(
    async (input: string, options: { storeUrl?: string; storeToken?: string }, self: Command) => {
      await rethrowWithHints(STORE_HINTS, async () => {
        const { runtime } = context;
        const format = await resolveOutputFormat(context, self);
        // UUIDs are reserved on the store, which is a remote write.
        assertWritable(self, runtime.env, "reserve DDF UUIDs on the store");

        const result: BulkUuidResult = { updated: [], skipped: [], invalid: [] };
        const toEdit: Array<{ file: string; content: string }> = [];
        for (const file of await findInputFiles(input, runtime.cwd)) {
          let content: string;
          let data: z.infer<typeof minimumSchema>;
          try {
            content = await fs.readFile(path.resolve(runtime.cwd, file), "utf8");
            data = minimumSchema.parse(JSON.parse(content));
          } catch (error) {
            const message = error instanceof z.ZodError ? "No schema field." : String(error);
            result.invalid.push({ file, message: `Not a valid DDF file: ${message}` });
            continue;
          }
          if (data.schema !== "devcap1.schema.json")
            result.skipped.push({ file, reason: "not_a_ddf" });
          else if (data.uuid) result.skipped.push({ file, reason: "has_uuid" });
          else toEdit.push({ file, content });
        }

        if (toEdit.length > MAX_FILES) {
          throw usageError(
            `${toEdit.length} files to edit, more than the ${MAX_FILES} the store reserves at once.`,
            "Run it on smaller directories.",
            "too_many_files",
          );
        }

        if (toEdit.length > 0) {
          const target = resolveStoreTarget({
            url: options.storeUrl,
            token: options.storeToken,
            env: runtime.env,
            accounts: await readStoreAccounts(context.config),
          });
          const client = createStoreClient({
            baseUrl: target.url,
            token: target.token,
            fetch: runtime.fetch,
          });
          const { uuids } = await client.request(uuid.generate, { count: toEdit.length });
          for (const [index, { file, content }] of toEdit.entries()) {
            const value = uuids[index]!;
            try {
              await fs.writeFile(path.resolve(runtime.cwd, file), setJSONUuid(content, value));
            } catch (error) {
              throw new CliError({
                exitCode: ExitCode.failure,
                kind: "filesystem",
                code: "write_failed",
                message: `Cannot write ${file}: ${error instanceof Error ? error.message : String(error)}`,
                hint: "Check the file's permissions, then run bulk uuid again.",
              });
            }
            result.updated.push({ file, uuid: value });
          }
        }

        if (format === "json") writeResult(runtime, "json", result);
        else {
          for (const { file, reason } of result.skipped)
            writeNotice(runtime, `Skipped ${file}: ${SKIP_REASONS[reason]}`);
          for (const { file, message } of result.invalid)
            writeNotice(runtime, `${file}: ${message}`);
          for (const { file, uuid: value } of result.updated)
            runtime.stdout.write(`${file}: ${value}\n`);
          if (toEdit.length === 0 && result.invalid.length === 0)
            writeNotice(runtime, "No files to edit.");
        }

        if (result.invalid.length > 0) {
          const partial = result.updated.length > 0;
          throw new CliError({
            exitCode: partial ? ExitCode.partial : ExitCode.failure,
            kind: "validation",
            code: partial ? "uuid_partial" : "invalid_files",
            message: `${plural(result.invalid.length, "file")} not valid DDF JSON${partial ? `; ${plural(result.updated.length, "file")} updated` : ""}.`,
            hint: "Fix the invalid files, then run bulk uuid again: files that got a UUID are skipped.",
          });
        }
      });
    },
  );
  return command;
}
