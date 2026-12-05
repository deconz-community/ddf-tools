import {
  account,
  avatar,
  bundle,
  createStoreClient,
  token,
  uploadBundles,
  user,
  type EndpointParams,
  type EndpointResult,
  type StoreBundleFile,
  type StoreClient,
  type StoreUploadState,
} from "@deconz-community/api-client/store";

export type { StoreClient, StoreUploadState };

export type SearchBundlesResult = EndpointResult<typeof bundle.search>;
export type BundleDetail = EndpointResult<typeof bundle.get>;
export type BundleVersionsResult = EndpointResult<typeof bundle.versions>;
export type BundleSignatureState = EndpointParams<typeof bundle.sign>["state"];
export type BundleSignatureResult = EndpointResult<typeof bundle.sign>;
export type BundleDeprecationResult = EndpointResult<typeof bundle.deprecate>;
export type StoreBundleUploadResult = Awaited<ReturnType<typeof uploadBundles>>;
export type StoreAccount = EndpointResult<typeof account.get>;
/** A public user: another store account as the store shows it to everyone. */
export type PublicStoreUser = EndpointResult<typeof user.get>;
export type StoreToken = EndpointResult<typeof token.list>["items"][number];
export type CreatedStoreToken = EndpointResult<typeof token.create>;

export interface StoreBundleSearchFilters {
  page?: number;
  limit?: number;
  vendor?: string;
  product?: string;
  manufacturer?: string;
  model?: string;
  hasKey?: string;
  showDeprecated?: boolean;
}

/**
 * A client for the toolbox. Without a token it relies on the browser's session
 * cookie; with one it sends `Authorization: Bearer` and no cookie.
 */
export function createToolboxStoreClient(
  baseUrl: string,
  fetchImpl?: typeof fetch,
  storeToken?: string,
): StoreClient {
  return createStoreClient({ baseUrl, fetch: fetchImpl, token: storeToken });
}

export function searchStoreBundles(client: StoreClient, filters: StoreBundleSearchFilters) {
  const { hasKey, showDeprecated, ...rest } = filters;
  return client.request(bundle.search, {
    ...rest,
    has_key: hasKey,
    show_deprecated: showDeprecated,
  });
}

export function downloadStoreBundle(client: StoreClient, bundleId: string) {
  return client.request(bundle.download, { id: bundleId });
}

export function getStoreBundle(client: StoreClient, bundleId: string) {
  return client.request(bundle.get, { id: bundleId });
}

export function getStoreBundleVersions(client: StoreClient, bundleId: string) {
  return client.request(bundle.versions, { id: bundleId });
}

export function uploadStoreBundles(
  client: StoreClient,
  files: StoreBundleFile[],
  state: StoreUploadState = "alpha",
) {
  return uploadBundles(client, files, state);
}

export function signStoreBundle(
  client: StoreClient,
  bundleId: string,
  state: BundleSignatureState,
): Promise<BundleSignatureResult> {
  return client.request(bundle.sign, { id: bundleId, state });
}

export function deprecateStoreBundle(
  client: StoreClient,
  bundleId: string,
  message: string | null,
): Promise<BundleDeprecationResult> {
  return client.request(bundle.deprecate, { id: bundleId, message });
}

export function storeBundleDownloadUrl(client: StoreClient, bundleId: string) {
  return client.url(bundle.download, { id: bundleId });
}

/** The public URL of a user's avatar, to show in an `<img>`. */
export function avatarUrl(client: StoreClient, userId: string) {
  return client.url(avatar.get, { id: userId });
}
