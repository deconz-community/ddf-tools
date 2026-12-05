import fs from "node:fs/promises";
import path from "node:path";
import { createValidator } from "@deconz-community/ddf-validator";
import { Command } from "commander";
import glob from "fast-glob";
import { ZodError } from "zod";
import { fromZodError } from "zod-validation-error";
import { addOutputOptions, resolveOutputFormat, type CliContext } from "./core/context";
import { CliError, ExitCode, rethrowWithHints, usageError } from "./core/errors";
import { plural, writeNotice, writeResult } from "./core/output";
import { createProgress } from "./core/progress";

interface FileDefinition {
  path: string;
  data: Record<string, unknown>;
}

/** What `validate --json` prints. */
export interface ValidateResult {
  validator: string;
  /** How many files went through the validator. */
  checked: number;
  skipped: Array<{ file: string; reason: "ddfvalidate_false" | "unknown_schema" }>;
  errors: Array<{ file: string; message: string }>;
}

/** The message of a validation error, one issue per line. */
export function validationMessage(error: unknown): string {
  if (error instanceof ZodError) {
    try {
      return fromZodError(error, { issueSeparator: "\n", prefix: null }).message;
    } catch {
      // Fall back to the error itself.
    }
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * The `.json` files under `directory`, sorted, as `directory` joined with their
 * relative path. A missing directory, or one without JSON files, is a usage error.
 */
export async function findJsonFiles(directory: string, cwd: string): Promise<string[]> {
  const absolute = path.resolve(cwd, directory);
  const stat = await fs.stat(absolute).catch(() => undefined);
  if (!stat?.isDirectory()) {
    throw usageError(
      stat ? `Not a directory: ${directory}.` : `No such directory: ${directory}.`,
      "Give the directory that holds the DDFs and their generic files.",
      "path_not_found",
    );
  }
  const files = await glob("**/*.json", { cwd: absolute });
  if (files.length === 0) {
    throw usageError(
      `No JSON file found in ${directory}.`,
      "Give the directory that holds the DDFs and their generic files.",
      "no_files",
    );
  }
  return files.sort().map((file) => path.join(directory, file));
}

export function validateCommand(context: CliContext): Command {
  const command = new Command("validate")
    .description("Validate DDF files")
    .requiredOption("-d, --directory <path>", "Directory to validate")
    .option("--no-skip", "Validate all files even if they have the ddfvalidate option to false");
  addOutputOptions(command);
  command.addHelpText(
    "after",
    [
      "",
      "Exit codes: 0 when every file is valid; 1 when a file is invalid (bad JSON, or",
      "rejected by the validator); 2 when the directory is missing or holds no JSON file.",
      "",
      "--json prints { validator, checked, skipped: [{ file, reason }], errors: [{ file, message }] }",
      "on stdout, also when files are invalid.",
    ].join("\n"),
  );

  command.action(async (options: { directory: string; skip: boolean }, self: Command) => {
    await rethrowWithHints(undefined, async () => {
      const { runtime } = context;
      const format = await resolveOutputFormat(context, self);
      const progress = createProgress(runtime, format);
      const validator = createValidator();
      const files = await findJsonFiles(options.directory, runtime.cwd);

      progress.start(`Loading ${plural(files.length, "file")} with validator ${validator.version}`);
      const result: ValidateResult = {
        validator: validator.version,
        checked: 0,
        skipped: [],
        errors: [],
      };
      const generic: FileDefinition[] = [];
      const ddf: FileDefinition[] = [];
      for (const file of files) {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(await fs.readFile(path.resolve(runtime.cwd, file), "utf8"));
        } catch (error) {
          result.errors.push({
            file,
            message: `Not a valid JSON file: ${validationMessage(error)}`,
          });
          continue;
        }
        if (options.skip && data?.ddfvalidate === false) {
          result.skipped.push({ file, reason: "ddfvalidate_false" });
          progress.info(`Skipping ${file}: its ddfvalidate option is false`);
          continue;
        }
        const schema = data?.schema;
        if (typeof schema === "string" && validator.isGeneric(schema))
          generic.push({ path: file, data });
        else if (typeof schema === "string" && validator.isDDF(schema))
          ddf.push({ path: file, data });
        else {
          result.skipped.push({ file, reason: "unknown_schema" });
          progress.warn(`Unknown schema for ${file}${schema ? `: ${JSON.stringify(schema)}` : ""}`);
        }
      }
      progress.succeed(`Loaded ${generic.length} generic and ${ddf.length} DDF files`);

      const kind = (type: string, total: number) => `${type} ${total === 1 ? "file" : "files"}`;
      const invalid = validator.bulkValidate(generic, ddf, {
        onSectionStart: (type, total) => progress.start(`Validating ${total} ${kind(type, total)}`),
        onSectionEnd: (type, total, errors) => {
          if (errors.length === 0) progress.succeed(`No errors in ${total} ${kind(type, total)}`);
          else progress.fail(`${plural(errors.length, "error")} in ${total} ${kind(type, total)}`);
        },
      });
      progress.stop();
      result.checked = generic.length + ddf.length;
      result.errors.push(
        ...invalid.map((entry) => ({ file: entry.path, message: validationMessage(entry.error) })),
      );
      result.errors.sort((a, b) => a.file.localeCompare(b.file));

      if (format === "json") writeResult(runtime, "json", result);
      else {
        for (const { file, message } of result.errors) {
          writeNotice(runtime, `File: ${file}\n    ${message.replaceAll("\n", "\n    ")}`);
        }
        if (result.errors.length === 0) {
          const { checked } = result;
          runtime.stdout.write(
            checked === 1 ? "1 file is valid.\n" : `All ${checked} files are valid.\n`,
          );
        }
      }
      const count = result.errors.length;
      if (count > 0) {
        throw new CliError({
          exitCode: ExitCode.failure,
          kind: "validation",
          code: "validation_failed",
          message: `${plural(count, "file")} ${count === 1 ? "is" : "are"} invalid.`,
          hint:
            format === "json"
              ? "Each file's error is in the errors of the result on stdout."
              : "Fix the files listed above, then run validate again.",
        });
      }
    });
  });
  return command;
}
