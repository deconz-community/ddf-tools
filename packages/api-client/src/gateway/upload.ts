import { ApiError } from "../core/error.js";
import {
  requestFailureResults,
  type BundleFile,
  type BundleUploadRequestFailure,
} from "../core/upload.js";
import type { GatewayClient } from "./client.js";
import * as ddf from "./endpoints/ddf.js";

export type GatewayBundleFile = BundleFile;

/** The outcome of one file of `uploadBundles`. */
export type GatewayBundleUploadResult =
  | { file: string; success: true; id: string }
  | { file: string; success: false; error: { code: string; message: string } }
  | BundleUploadRequestFailure;

/**
 * Uploads bundles to a gateway, one request per file, and returns one result
 * per file, in order. A file the gateway refuses gives `success: false` with
 * the `ApiError` code (`invalid_ddf_bundle`, or `http_<status>` for an error
 * without one); it does not stop the others. A gateway that cannot be reached
 * for the first file throws the `network` `ApiError`; after that, the file
 * fails with `request_failed` and the ones left with `not_sent`.
 */
export async function uploadBundles(
  client: GatewayClient,
  files: GatewayBundleFile[],
): Promise<{ results: GatewayBundleUploadResult[] }> {
  const results: GatewayBundleUploadResult[] = [];
  for (const [index, file] of files.entries()) {
    try {
      const { id } = await client.request(ddf.uploadBundle, { data: file });
      results.push({ file: file.name, success: true, id });
    } catch (error) {
      if (!(error instanceof ApiError) || error.kind === "network") {
        results.push(...requestFailureResults(error, index, [file], files.slice(index + 1)));
        break;
      }
      results.push({
        file: file.name,
        success: false,
        error: {
          code: error.code ?? (error.status === undefined ? error.kind : `http_${error.status}`),
          message: error.message,
        },
      });
    }
  }
  return { results };
}
