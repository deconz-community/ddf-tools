// Contract relied on by deconz-community/ddf-tools-action: changing anything
// here is a breaking change of `@deconz-community/api-client/store`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import {
  ApiError,
  STORE_ERROR_CODES,
  bundle,
  createStoreClient,
  uploadBundles,
  type StoreErrorCode,
  type StoreUploadErrorCode,
} from "../src/store/index.js";
import { recordingFetch, storeUrl } from "./support/store.js";

const frozenCodes = [
  "avatar_not_found",
  "avatar_too_large",
  "avatars_unavailable",
  "bundle_forbidden",
  "bundle_hash_already_exists",
  "bundle_not_found",
  "contributor_required",
  "csrf_rejected",
  "duplicate_signature",
  "email_delivery_failed",
  "email_exists",
  "email_not_verified",
  "internal_error",
  "invalid_api_token",
  "invalid_bundle",
  "invalid_credentials",
  "invalid_deprecation_message",
  "invalid_desc",
  "invalid_image",
  "invalid_image_size",
  "invalid_request",
  "invalid_signature",
  "invalid_token",
  "invalid_user",
  "missing_uuid",
  "missing_version_deconz",
  "not_found",
  "origin_not_allowed",
  "profile_conflict",
  "rate_limited",
  "signing_failed",
  "system_key_invalid",
  "system_signing_unavailable",
  "token_not_found",
  "token_revoked",
  "unauthenticated",
  "uploader_keypair_invalid",
  "uploader_keypair_mismatch",
  "uploader_keypair_missing",
  "user_not_found",
  "username_exists",
  "uuid_forbidden",
  "validation_error",
];

/** Every error code the store app can send, read from its source. */
function codesEmittedByTheStore() {
  const root = resolve(import.meta.dirname, "../../../apps/store/src");
  const files: string[] = [];
  (function walk(directory: string) {
    for (const entry of readdirSync(directory)) {
      const path = join(directory, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith(".ts")) files.push(path);
    }
  })(root);
  const emitter =
    /(?:\bcode:\s*|\bfailure\(\s*context,\s*\d+,\s*|\berrorResponse\(\s*context,\s*\d+,\s*|\bnew UploadError\(\s*|\bfileFailure\(\s*[^,]+,\s*|\bauthenticationErrorResponse\(\s*context,\s*|\berror:\s*)"([a-z]+(?:_[a-z]+)*)"/g;
  const codes = new Set<string>();
  for (const file of files) {
    for (const match of readFileSync(file, "utf8").matchAll(emitter)) codes.add(match[1]!);
  }
  return [...codes].sort();
}

describe("store contract", () => {
  it("freezes the store's error codes", () => {
    expect([...STORE_ERROR_CODES].sort()).toEqual(frozenCodes);
    expectTypeOf<StoreErrorCode>().toEqualTypeOf<(typeof STORE_ERROR_CODES)[number]>();
  });

  it("knows every error code the store app sends", () => {
    expect(codesEmittedByTheStore()).toEqual(frozenCodes);
  });

  it("only gives per-file upload codes that are store error codes", () => {
    expectTypeOf<StoreUploadErrorCode>().toExtend<StoreErrorCode>();
    expectTypeOf<"bundle_hash_already_exists">().toExtend<StoreUploadErrorCode>();
  });

  it("throws an ApiError shaped for callers that branch on kind, code and status", async () => {
    const { fetch } = recordingFetch(() =>
      Response.json(
        {
          error: {
            code: "contributor_required",
            message: "Only contributors can sign.",
            details: { state: "stable" },
          },
        },
        { status: 403 },
      ),
    );
    const client = createStoreClient({ baseUrl: storeUrl, fetch });

    const error = await client
      .request(bundle.sign, { id: "one", state: "stable" })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: "ApiError",
      kind: "store",
      status: 403,
      code: "contributor_required",
      message: "Only contributors can sign.",
      details: { state: "stable" },
    });
    expectTypeOf<ApiError["kind"]>().toEqualTypeOf<
      "network" | "http" | "deconz" | "store" | "parse"
    >();
  });

  it("keeps the per-file upload result shape", async () => {
    const { fetch } = recordingFetch(() =>
      Response.json({
        results: [
          { file: "one.ddb", success: true, id: "bundle-one" },
          {
            file: "two.ddb",
            success: false,
            error: { code: "bundle_hash_already_exists", message: "Already uploaded." },
          },
        ],
      }),
    );
    const client = createStoreClient({ baseUrl: storeUrl, token: "ddf_token", fetch });

    const { results } = await uploadBundles(client, [
      { name: "one.ddb", content: new Blob(["one"]) },
      { name: "two.ddb", content: new Blob(["two"]) },
    ]);

    expect(results).toEqual([
      { file: "one.ddb", success: true, id: "bundle-one" },
      {
        file: "two.ddb",
        success: false,
        error: { code: "bundle_hash_already_exists", message: "Already uploaded." },
      },
    ]);
  });
});
