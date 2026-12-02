import type { z } from "zod";
import * as bundle from "./endpoints/bundle.js";
import type { StoreClient } from "./client.js";
import type { bundleUploadErrorCodeSchema, bundleUploadFileResultSchema } from "./schemas.js";

/** The store accepts at most this many files per upload request. */
const batchSize = 100;

export type StoreUploadState = "alpha" | "beta" | "stable";
export type StoreUploadErrorCode = z.output<typeof bundleUploadErrorCodeSchema>;
export type StoreBundleUploadFileResult = z.output<typeof bundleUploadFileResultSchema>;

export interface StoreBundleFile {
  name: string;
  content: Blob;
}

/**
 * Uploads bundles in batches of 100 and returns one result per file, in order.
 * A file the store refuses gives `success: false` with its `error.code`
 * (`bundle_hash_already_exists` for a bundle already on the store). A failure
 * of a whole request (network, authentication…) throws an `ApiError`.
 */
export async function uploadBundles(
  client: StoreClient,
  files: StoreBundleFile[],
  state: StoreUploadState = "alpha",
): Promise<{ results: StoreBundleUploadFileResult[] }> {
  const results: StoreBundleUploadFileResult[] = [];
  for (let offset = 0; offset < files.length; offset += batchSize) {
    const response = await client.request(bundle.upload, {
      state,
      files: files.slice(offset, offset + batchSize),
    });
    results.push(...response.results);
  }
  return { results };
}
