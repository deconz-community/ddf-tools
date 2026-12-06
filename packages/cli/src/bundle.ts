import type { Source, ValidationError } from "@deconz-community/ddf-bundler";
import fs from "node:fs/promises";
import path from "node:path";
import {
  buildFromFiles,
  createSource,
  encode,
  generateHash,
  sign,
} from "@deconz-community/ddf-bundler";
import { createValidator } from "@deconz-community/ddf-validator";
import { STORE_UPLOAD_STATES, type StoreUploadState } from "@deconz-community/api-client/store";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { Command } from "commander";
import glob from "fast-glob";
import { ZodError } from "zod";
import { fromZodError } from "zod-validation-error";
import { createDateReader, FILE_MODIFIED_METHODS, type FileModifiedMethod } from "./bundle-dates";
import {
  addOutputOptions,
  addReadOnlyOption,
  addVerboseOption,
  isVerbose,
  assertWritable,
  resolveOutputFormat,
  type CliContext,
} from "./core/context";
import { CliError, ExitCode, rethrowWithHints, usageError } from "./core/errors";
import { plural, writeNotice, writeResult } from "./core/output";
import { createProgress } from "./core/progress";
import { readStdinSecret } from "./core/runtime";
import { addRemovedOption, STORE_TOKEN_REMOVED } from "./core/removed";
import { readStoreAccounts } from "./store/accounts";
import { openStoreClient, STORE_HINTS } from "./store/group";
import { publishBundles, publishFailure, type PublishResult } from "./store/publish";
import { resolveStoreTarget } from "./store/target";
import { DEFAULT_STORE_URL } from "./store/url";

/** Bundles built at once. */
const CONCURRENCY = 8;

interface BundleOptions {
  generic?: string;
  outDir?: string;
  validate: boolean;
  privateKeyStdin?: boolean;
  upload: boolean;
  storeUrl?: string;
  state: string;
  fileModifiedMethod: string;
  debug: boolean;
}

/** One bundle in `bundle --json`. */
export interface BuiltBundle {
  /** The DDF the bundle is built from, as given or found under the given directory. */
  source: string;
  name: string;
  hash: string;
  /** The validation embedded in the bundle: `skipped` with `--no-validate`. */
  validation: "success" | "error" | "skipped";
  /** Where the bundle was written, with `-o, --out-dir`. */
  path?: string;
}

/** What `bundle --json` prints: `results` only with `--upload`. */
export interface BundleResult {
  bundles: BuiltBundle[];
  results?: PublishResult[];
}

const HELP = `
Exit codes:
  0  every bundle is built (and written or uploaded)
  1  a DDF cannot be bundled or written, or the store refuses every bundle
  2  usage: neither --upload nor -o, a missing path, an unknown state or method,
     no generic directory, or --read-only with --upload
  3  the store refuses the token; 4 not found; 5 the store cannot be reached
  6  the store takes only some of the bundles

Validation errors do not fail the command: they are embedded in the bundle.
--json (or --output json) prints
{ bundles: [{ source, name, hash, validation, path? }], results?: [...] }, where
results is the per-file upload result of store bundle upload.`;

async function assertDirectory(given: string | undefined, absolute: string, what: string) {
  const stat = await fs.stat(absolute).catch(() => undefined);
  if (stat?.isDirectory()) return;
  throw usageError(
    stat ? `${what} is not a directory: ${given}.` : `No such ${what}: ${given}.`,
    `Give an existing directory for the ${what}.`,
    "path_not_found",
  );
}

/** The directory of `filePath`, or of a parent, that holds `generic/constants.json`. */
async function findGenericDirectory(filePath: string): Promise<string | undefined> {
  const directoryPath = path.dirname(filePath);
  try {
    await fs.access(path.join(directoryPath, "generic", "constants.json"));
    return path.join(directoryPath, "generic");
  } catch {
    if (path.dirname(directoryPath) === directoryPath) return undefined;
    return findGenericDirectory(directoryPath);
  }
}

function getCommonParentDirectory(pathA: string, pathB: string): string {
  const a = path.resolve(pathA).split(path.sep);
  const b = path.resolve(pathB).split(path.sep);
  const common: string[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) break;
    common.push(a[i]!);
  }
  return common.join(path.sep) || path.parse(pathA).root;
}

/** The DDF files to bundle: `input` itself, or the `.json` files under it, sorted. */
async function findSources(input: string, cwd: string) {
  const absolute = path.resolve(cwd, input);
  const stat = await fs.stat(absolute).catch(() => undefined);
  if (!stat) {
    throw usageError(
      `No such file or directory: ${input}.`,
      "Give a DDF file or a directory that holds DDFs.",
      "path_not_found",
    );
  }
  const sources = stat.isDirectory()
    ? (await glob("**/*.json", { cwd: absolute }))
        .sort((a, b) => a.localeCompare(b))
        .map((file) => ({ source: path.join(input, file), absolute: path.join(absolute, file) }))
    : [{ source: input, absolute }];
  if (sources.length === 0) {
    throw usageError(
      `No JSON file found in ${input}.`,
      "Give a DDF file or a directory that holds DDFs.",
      "no_files",
    );
  }
  return sources;
}

/** Validation errors by absolute path, for every DDF and generic file. */
async function validateSources(files: string[]): Promise<{
  version: string;
  errors: Map<string, ValidationError[]>;
}> {
  const validator = createValidator();
  const errors = new Map<string, ValidationError[]>();
  const generic: Array<{ path: string; data: unknown }> = [];
  const ddf: Array<{ path: string; data: unknown }> = [];
  for (const file of files) {
    try {
      const data = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
      const schema = data.schema;
      if (typeof schema === "string" && validator.isGeneric(schema))
        generic.push({ path: file, data });
      else if (typeof schema === "string" && validator.isDDF(schema))
        ddf.push({ path: file, data });
    } catch (error) {
      errors.set(file, [
        { type: "simple", message: error instanceof Error ? error.message : String(error), file },
      ]);
    }
  }
  for (const entry of validator.bulkValidate(generic, ddf)) {
    const found: ValidationError[] =
      entry.error instanceof ZodError
        ? fromZodError(entry.error).details.map((detail) => ({
            type: "code",
            message: detail.message,
            file: entry.path,
            path: [detail.path.join("/")],
          }))
        : [{ type: "simple", message: entry.error.toString(), file: entry.path }];
    errors.set(entry.path, [...(errors.get(entry.path) ?? []), ...found]);
  }
  return { version: validator.version, errors };
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function bundleCommand(context: CliContext): Command {
  const command = new Command("bundle")
    .description("Create a bundle from a file")
    .argument("<path>", "Source DDF file / directory")
    .option(
      "-g, --generic <path>",
      "Generic directory path, by default it will search for a generic directory in the source directory",
    )
    .option("-o, --out-dir <path>", "Output directory path")
    .option("--no-validate", "Disable validation of the DDF file")
    .option(
      "--private-key-stdin",
      "Read the private keys to sign the bundles with from stdin (hex, separated by commas or whitespace)",
    )
    .option("--upload", "Upload the bundle to the store after creating it", false)
    .option(
      "-s, --store-url <url>",
      `The store to upload to (default: DDF_STORE_URL, then the default store account, then ${DEFAULT_STORE_URL})`,
    )
    .option(
      "--state <state>",
      `The state to upload the bundles at (${STORE_UPLOAD_STATES.join(", ")})`,
      "alpha",
    );
  addRemovedOption(command, "--store-token <token>", STORE_TOKEN_REMOVED);
  addRemovedOption(command, "--private-key <privateKey>", {
    message: "--private-key was removed in 2.0.0: a secret is never given as an argument.",
    hint: 'Pipe the keys into --private-key-stdin: echo "$PRIVATE_KEY" | ddf-tools bundle … --private-key-stdin',
  });
  addRemovedOption(command, "--store-bundle-status <status>", {
    message: "--store-bundle-status was renamed --state in 2.0.0.",
    hint: `Use --state <${STORE_UPLOAD_STATES.join("|")}>.`,
  });
  addReadOnlyOption(command);
  addVerboseOption(command);
  command
    .option(
      "--file-modified-method <method>",
      "Method to use to get the last modified date of the files (gitlog, mtime, ctime)",
      "gitlog",
    )
    .option("--debug", "Enable debug log", false);
  addOutputOptions(command);
  command.addHelpText("after", HELP);

  command.action(async (input: string, options: BundleOptions, self: Command) => {
    await rethrowWithHints(STORE_HINTS, async () => {
      const { runtime } = context;
      const format = await resolveOutputFormat(context, self);
      if (options.upload) assertWritable(self, runtime.env, "upload bundles to the store");
      const resolve = (given: string) => path.resolve(runtime.cwd, given);

      // #region Validate options
      if (!options.upload && !options.outDir) {
        throw usageError(
          "Nothing to do with the bundles.",
          "Give -o, --out-dir <directory> to write them, --upload to publish them, or both.",
          "missing_target",
        );
      }
      if (!(STORE_UPLOAD_STATES as readonly string[]).includes(options.state)) {
        throw usageError(
          `Unknown state "${options.state}".`,
          `Use one of: ${STORE_UPLOAD_STATES.join(", ")}.`,
          "invalid_state",
        );
      }
      if (!(FILE_MODIFIED_METHODS as readonly string[]).includes(options.fileModifiedMethod)) {
        throw usageError(
          `Unknown file modified method "${options.fileModifiedMethod}".`,
          `Use one of: ${FILE_MODIFIED_METHODS.join(", ")}.`,
          "invalid_method",
        );
      }
      if (options.outDir)
        await assertDirectory(options.outDir, resolve(options.outDir), "output directory");
      if (options.generic)
        await assertDirectory(options.generic, resolve(options.generic), "generic directory");
      const sources = await findSources(input, runtime.cwd);
      const privateKeys = options.privateKeyStdin
        ? (await readStdinSecret(runtime, "--private-key-stdin")).split(/[\s,]+/).filter(Boolean)
        : [];
      // #endregion

      const progress = createProgress(runtime, format);
      const debug = (message: string) => options.debug && progress.info(message);
      const lastModified = createDateReader(options.fileModifiedMethod as FileModifiedMethod, {
        warn: (message) => progress.warn(message),
        debug,
      });

      progress.start(`Loading ${plural(sources.length, "file")} from disk`);
      const found = options.generic
        ? resolve(options.generic)
        : await findGenericDirectory(sources[0]!.absolute);
      if (found === undefined) {
        progress.stop();
        throw usageError(
          `No generic directory found above ${sources[0]!.source}.`,
          "Give it with -g, --generic <path>: the directory that holds constants.json.",
          "generic_not_found",
        );
      }
      const genericDirectory = path.resolve(found);
      debug(`Using generic directory '${genericDirectory}'`);
      const toBundle = sources.filter(({ absolute }) => !absolute.startsWith(genericDirectory));

      let validation: Awaited<ReturnType<typeof validateSources>> | undefined;
      if (options.validate) {
        progress.start("Pre-validating source files");
        const genericFiles = (await glob("**/*.json", { cwd: genericDirectory })).map((file) =>
          path.join(genericDirectory, file),
        );
        validation = await validateSources([
          ...new Set([...toBundle.map(({ absolute }) => absolute), ...genericFiles]),
        ]);
      }

      // Storing Promises prevents duplicate git log calls when concurrent bundles
      // request the same generic file before either finishes loading it.
      const sourcePromises = new Map<string, Promise<Source>>();
      const getOrCreateSource = (urlPath: string): Promise<Source> => {
        let promise = sourcePromises.get(urlPath);
        if (promise) return promise;
        const filePath = urlPath.replace("file://", "");
        promise = fs.readFile(filePath).then(async (data) =>
          createSource(new Blob([data]), {
            path: urlPath,
            last_modified: await lastModified(filePath),
          }),
        );
        sourcePromises.set(urlPath, promise);
        return promise;
      };

      // In source order, whatever order the concurrent builds finish in.
      const built: Array<BuiltBundle & { encoded: Blob }> = [];
      let done = 0;
      const buildOne = async ({ source, absolute }: (typeof toBundle)[number], index: number) => {
        debug(`Bundling file '${source}'`);
        let bundle;
        try {
          bundle = await buildFromFiles(`file://${genericDirectory}`, `file://${absolute}`, (url) =>
            getOrCreateSource(url),
          );
        } catch (error) {
          throw new CliError({
            exitCode: ExitCode.failure,
            kind: "validation",
            code: "bundle_failed",
            message: `Cannot bundle ${source}: ${messageOf(error)}`,
            hint: "Check the DDF and the generic files it references, or run validate on them.",
          });
        }

        if (validation) {
          const bundleRoot = getCommonParentDirectory(genericDirectory, path.dirname(absolute));
          const errors: ValidationError[] = [];
          for (const file of bundle.data.files) {
            if (file.type !== "JSON" && file.type !== "DDFC") continue;
            const lookups = [path.resolve(bundleRoot, file.path)];
            if (file.path === "generic/constants_min.json")
              lookups.push(path.join(genericDirectory, "constants.json"));
            for (const lookup of lookups) {
              for (const error of validation.errors.get(lookup) ?? [])
                errors.push({ ...error, file: file.path });
            }
          }
          bundle.data.validation =
            errors.length === 0
              ? { result: "success", version: validation.version }
              : { result: "error", version: validation.version, errors };
          if (errors.length > 0)
            progress.warn(`${source}: ${plural(errors.length, "validation error")} in the bundle`);
        }

        let encoded = encode(bundle);
        for (const key of privateKeys) encoded = await sign(encoded, [{ key: hexToBytes(key) }]);
        bundle.data.hash = await generateHash(bundle.data);
        const hash = bytesToHex(bundle.data.hash);
        const entry: BuiltBundle & { encoded: Blob } = {
          source,
          name: bundle.data.name,
          hash,
          validation: bundle.data.validation?.result ?? "skipped",
          encoded,
        };

        if (options.outDir) {
          entry.path = path.join(options.outDir, `${bundle.data.name}-${hash.substring(0, 8)}.ddb`);
          try {
            await fs.writeFile(resolve(entry.path), encoded.stream());
          } catch (error) {
            throw new CliError({
              exitCode: ExitCode.failure,
              kind: "filesystem",
              code: "write_failed",
              message: `Cannot write ${entry.path}: ${messageOf(error)}`,
              hint: "Check that the output directory is writable.",
            });
          }
        }
        built[index] = entry;
        progress.start(`Bundled ${++done}/${toBundle.length} files`);
      };

      try {
        for (let i = 0; i < toBundle.length; i += CONCURRENCY)
          await Promise.all(toBundle.slice(i, i + CONCURRENCY).map((s, j) => buildOne(s, i + j)));
      } finally {
        progress.stop();
      }
      progress.succeed(`Bundled ${plural(built.length, "file")}`);

      let results: PublishResult[] | undefined;
      if (options.upload) {
        const state = options.state as StoreUploadState;
        const target = resolveStoreTarget({
          url: options.storeUrl,
          env: runtime.env,
          accounts: await readStoreAccounts(context.config),
        });
        const client = openStoreClient({
          baseUrl: target.url,
          token: target.token,
          fetch: runtime.fetch,
          warn: (message) => progress.warn(message),
          verbose: isVerbose(self, runtime.env),
        });
        progress.start(`Uploading ${plural(built.length, "bundle")} to ${target.url}`);
        // One bundle is one request; more may take several.
        context.dry.final = built.length === 1;
        try {
          results = await publishBundles(
            client,
            built.map(({ source, name, encoded }) => ({
              file: source,
              name,
              load: async () => encoded,
            })),
            state,
          );
        } finally {
          progress.stop();
        }
      }

      const bundles: BuiltBundle[] = built.map(
        ({ source, name, hash, validation, path: written }) => ({
          source,
          name,
          hash,
          validation,
          ...(written === undefined ? {} : { path: written }),
        }),
      );
      if (format === "json") {
        writeResult(runtime, "json", {
          bundles,
          ...(results ? { results } : {}),
        } satisfies BundleResult);
      } else {
        for (const { source, path: written } of bundles)
          if (written) runtime.stdout.write(`${source} written to ${written}\n`);
        for (const result of results ?? []) {
          if (result.success)
            runtime.stdout.write(`${result.file} uploaded (${options.state}): ${result.url}\n`);
          else
            writeNotice(
              runtime,
              `${result.file} failed: ${result.error.code} - ${result.error.message}`,
            );
        }
      }
      const failure = results && publishFailure(results);
      if (failure) throw failure;
    });
  });
  return command;
}
