import type { z } from "zod";
import {
  requestFailureResults,
  type BundleFile,
  type BundleUploadRequestFailure,
} from "../core/upload.js";
import * as bundle from "./endpoints/bundle.js";
import type { StoreClient } from "./client.js";
import {
  uploadStateSchema,
  type bundleUploadErrorCodeSchema,
  type bundleUploadFileResultSchema,
} from "./schemas.js";

/** The store accepts at most this many files per upload request. */
const batchSize = 100;

/** The bundle states a bundle can be uploaded or signed at (deprecated is set apart). */
export const STORE_UPLOAD_STATES = uploadStateSchema.options;
export type StoreUploadState = z.output<typeof uploadStateSchema>;
export type StoreUploadErrorCode = z.output<typeof bundleUploadErrorCodeSchema>;
/** The outcome of one file: the store's answer, or a failure of its request. */
export type StoreBundleUploadFileResult =
  | z.output<typeof bundleUploadFileResultSchema>
  | BundleUploadRequestFailure;

export type StoreBundleFile = BundleFile;

/**
 * Uploads bundles in batches of 100 and returns one result per file, in order.
 * A file the store refuses gives `success: false` with its `error.code`
 * (`bundle_hash_already_exists` for a bundle already on the store). A failure
 * of the first request (network, authentication…) throws an `ApiError`; a
 * later one fails the files of its batch with `request_failed` and the files
 * left with `not_sent`, keeping the results of the batches already sent.
 */
export async function uploadBundles(
  client: StoreClient,
  files: StoreBundleFile[],
  state: StoreUploadState = "alpha",
): Promise<{ results: StoreBundleUploadFileResult[] }> {
  const results: StoreBundleUploadFileResult[] = [];
  for (let offset = 0; offset < files.length; offset += batchSize) {
    const batch = files.slice(offset, offset + batchSize);
    try {
      const response = await client.request(bundle.upload, { state, files: batch });
      results.push(...response.results);
    } catch (error) {
      results.push(...requestFailureResults(error, offset, batch, files.slice(offset + batchSize)));
      break;
    }
  }
  return { results };
}
