import fs from "node:fs/promises";
import path from "node:path";
import {
  bundle,
  uploadBundles,
  type StoreClient,
  type StoreUploadState,
} from "@deconz-community/api-client/store";
import glob from "fast-glob";
import { CliError, ExitCode, usageError } from "../core/errors";

/** A bundle to publish. */
export interface BundleSource {
  /** How the file is reported in the results: the path as given, or a bundle name. */
  file: string;
  /** The file name sent to the store. */
  name: string;
  /** Reads the bundle. */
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
 * Publishes bundles through `uploadBundles` and gives one result per source,
 * in order, each success with its download URL.
 *
 * A file that cannot be read fails on its own (`read_failed`) and is not sent.
 * The rest is `uploadBundles`: a failed first request throws, a later one fails
 * the files of its batch (`request_failed`) and the files not sent (`not_sent`).
 */
export async function publishBundles(
  client: StoreClient,
  sources: BundleSource[],
  state: StoreUploadState,
): Promise<PublishResult[]> {
  const loaded: Array<PublishResult | { source: BundleSource; content: Blob }> = [];
  for (const source of sources) {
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
  const { results } =
    sendable.length === 0
      ? { results: [] }
      : await uploadBundles(
          client,
          sendable.map(({ source, content }) => ({ name: source.name, content })),
          state,
        );
  let next = 0;
  return loaded.map((entry): PublishResult => {
    if (!("source" in entry)) return entry;
    const result = results[next++]!;
    const file = entry.source.file;
    return result.success
      ? { file, success: true, id: result.id, url: client.url(bundle.download, { id: result.id }) }
      : { file, success: false, error: { code: result.error.code, message: result.error.message } };
  });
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
