import { ApiError } from "./error.js";

/** A DDF bundle to upload: the file name sent, and its content. */
export interface BundleFile {
  name: string;
  content: Blob;
}

/**
 * Why a file of `uploadBundles` failed without an answer from the server: its
 * request failed after earlier files were uploaded (`request_failed`), or it
 * was not sent after that (`not_sent`).
 */
export type BundleUploadRequestFailureCode = "request_failed" | "not_sent";

/** A file that failed without an answer from the server. */
export interface BundleUploadRequestFailure {
  file: string;
  success: false;
  error: { code: BundleUploadRequestFailureCode; message: string };
}

/**
 * The results of the files left when a request fails after earlier files were
 * uploaded: `request_failed` for the files of that request, `not_sent` for the
 * others. A failure before anything was uploaded is rethrown instead, so the
 * caller gets the `ApiError` (an unreachable server, a rejected token…).
 */
export function requestFailureResults(
  error: unknown,
  uploaded: number,
  failed: BundleFile[],
  notSent: BundleFile[],
): BundleUploadRequestFailure[] {
  if (uploaded === 0 || !(error instanceof ApiError)) throw error;
  return [
    ...failed.map((file) => ({
      file: file.name,
      success: false as const,
      error: { code: "request_failed" as const, message: error.message },
    })),
    ...notSent.map((file) => ({
      file: file.name,
      success: false as const,
      error: { code: "not_sent" as const, message: "Not sent after a failed request." },
    })),
  ];
}
