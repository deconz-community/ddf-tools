import fs from "node:fs/promises";
import path from "node:path";
import {
  ApiError,
  bundle,
  uploadBundles,
  type StoreClient,
  type StoreUploadState,
} from "@deconz-community/api-client/store";
import glob from "fast-glob";
import { CliError, ExitCode, usageError } from "../core/errors";

/** The store accepts at most this many files per upload request. */
const BATCH_SIZE = 100;

/** A bundle to publish. */
export interface BundleSource {
  /** How the file is reported in the results: the path as given, or a bundle name. */
  file: string;
  /** The file name sent to the store. */
  name: string;
  /** Reads the bundle, once its batch is sent. */
  load(): Promise<Blob>;
}

/** The outcome of one file, as `store bundle upload --json` prints it. */
export type PublishResult =
  | { file: string; success: true; id: string; url: string }
  | { file: string; success: false; error: { code: string; message: string } };

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Publishes bundles in batches, through `uploadBundles`, and gives one result
 * per source, in order, each success with its download URL.
 *
 * A file that cannot be read, or that the store refuses, fails on its own. A
 * failed request (network, authentication…) throws as long as nothing has been
 * published; after that, it fails the files of its batch and the files not sent
 * yet (`not_sent`), so the caller still reports what was published.
 */
export async function publishBundles(
  client: StoreClient,
  sources: BundleSource[],
  state: StoreUploadState,
  options: { batchSize?: number } = {},
): Promise<PublishResult[]> {
  const batchSize = options.batchSize ?? BATCH_SIZE;
  const results: PublishResult[] = [];
  let published = false;
  for (let offset = 0; offset < sources.length; offset += batchSize) {
    const batch = sources.slice(offset, offset + batchSize);
    const loaded: Array<PublishResult | { source: BundleSource; content: Blob }> = [];
    for (const source of batch) {
      try {
        loaded.push({ source, content: await source.load() });
      } catch (error) {
        loaded.push({
          file: source.file,
          success: false,
          error: { code: "read_failed", message: messageOf(error) },
        });
      }
    }
    const sendable = loaded.filter((entry) => "source" in entry);
    let answers: PublishResult[] = [];
    if (sendable.length > 0) {
      try {
        const response = await uploadBundles(
          client,
          sendable.map(({ source, content }) => ({ name: source.name, content })),
          state,
        );
        answers = response.results.map((result, index) => {
          const file = sendable[index]!.source.file;
          return result.success
            ? {
                file,
                success: true,
                id: result.id,
                url: client.url(bundle.download, { id: result.id }),
              }
            : {
                file,
                success: false,
                error: { code: result.error.code, message: result.error.message },
              };
        });
        published = true;
      } catch (error) {
        if (!published) throw error;
        const code = (error instanceof ApiError && error.code) || "request_failed";
        answers = sendable.map(({ source }) => ({
          file: source.file,
          success: false,
          error: { code, message: messageOf(error) },
        }));
        results.push(...merge(loaded, answers));
        for (const source of sources.slice(offset + batchSize)) {
          results.push({
            file: source.file,
            success: false,
            error: { code: "not_sent", message: "Not sent after a failed request." },
          });
        }
        return results;
      }
    }
    results.push(...merge(loaded, answers));
  }
  return results;
}

/**
 * The failure a publish ends with: none when every file is published, exit
 * code 6 (`upload_partial`) for some, 1 (`upload_failed`) for none.
 */
export function publishFailure(results: PublishResult[]): CliError | undefined {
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

/** The batch's results in source order: read failures as they are, the store's answers in between. */
function merge(
  loaded: Array<PublishResult | { source: BundleSource; content: Blob }>,
  answers: PublishResult[],
): PublishResult[] {
  let next = 0;
  return loaded.map((entry) => ("source" in entry ? answers[next++]! : entry));
}

/** A bundle file found on disk: as reported, and where it is. */
export interface BundleFile {
  file: string;
  path: string;
}

/**
 * The `.ddb` files behind `paths`: a file as given, a directory walked
 * recursively with its files sorted. The paths keep their order, and a file
 * found twice is kept once. A missing path, or no file at all, is a usage error.
 */
export async function collectBundleFiles(paths: string[], cwd: string): Promise<BundleFile[]> {
  const found: BundleFile[] = [];
  const seen = new Set<string>();
  const add = (file: string, absolute: string) => {
    if (seen.has(absolute)) return;
    seen.add(absolute);
    found.push({ file, path: absolute });
  };
  for (const given of paths) {
    const absolute = path.resolve(cwd, given);
    const stat = await fs.stat(absolute).catch(() => undefined);
    if (!stat) {
      throw usageError(
        `No such file or directory: ${given}.`,
        "Give .ddb files or directories that contain some.",
        "path_not_found",
      );
    }
    if (!stat.isDirectory()) {
      add(given, absolute);
      continue;
    }
    const files = await glob("**/*.ddb", { cwd: absolute, caseSensitiveMatch: false });
    for (const file of files.sort()) add(path.join(given, file), path.join(absolute, file));
  }
  if (found.length === 0) {
    throw usageError(
      `No .ddb file found in ${paths.join(", ")}.`,
      "Give .ddb files or directories that contain some.",
      "no_bundles",
    );
  }
  return found;
}
