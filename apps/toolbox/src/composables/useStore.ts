import { user } from "@deconz-community/api-client/store";
import {
  avatarUrl,
  createToolboxStoreClient,
  deprecateStoreBundle,
  downloadStoreBundle,
  getStoreBundle,
  getStoreBundleVersions,
  searchStoreBundles,
  signStoreBundle,
  storeBundleDownloadUrl,
  uploadStoreBundles,
} from "~/lib/store-api";
import type {
  BundleSignatureState,
  BundleDetail,
  PublicStoreUser,
  StoreBundleSearchFilters,
  BundleVersionsResult,
  StoreUploadState,
} from "~/lib/store-api";

export type PublicUser = PublicStoreUser;

export type { BundleSignatureState };

export function useStore() {
  const store = useAppMachine("store");
  /** The machine's client: set once the store answered, cleared when it is offline. */
  const client = computed(() => store.state?.context.storeClient);
  const profile = computed(() => store.state?.context.profile);
  const storeUrl = computed(() => store.state?.context.storeApiUrl);
  // Public bundle calls do not wait for the machine, as before: they only need a URL.
  const bundleClient = computed(() =>
    storeUrl.value ? createToolboxStoreClient(storeUrl.value) : undefined,
  );

  const searchBundles = async (filters: StoreBundleSearchFilters) =>
    bundleClient.value ? await searchStoreBundles(bundleClient.value, filters) : undefined;

  const downloadBundle = async (bundleId: string) =>
    bundleClient.value ? await downloadStoreBundle(bundleClient.value, bundleId) : undefined;

  const uploadBundles = async (
    files: Array<{ name: string; content: Blob }>,
    state: StoreUploadState = "alpha",
  ) =>
    bundleClient.value ? await uploadStoreBundles(bundleClient.value, files, state) : undefined;

  const signBundle = async (bundleId: string, state: BundleSignatureState) =>
    bundleClient.value ? await signStoreBundle(bundleClient.value, bundleId, state) : undefined;

  const deprecateBundle = async (bundleId: string, message: string | null) =>
    bundleClient.value
      ? await deprecateStoreBundle(bundleClient.value, bundleId, message)
      : undefined;

  const getBundle = async (bundleId: string): Promise<BundleDetail | undefined> =>
    bundleClient.value ? await getStoreBundle(bundleClient.value, bundleId) : undefined;

  const getBundleVersions = async (bundleId: string): Promise<BundleVersionsResult | undefined> =>
    bundleClient.value ? await getStoreBundleVersions(bundleClient.value, bundleId) : undefined;

  const bundleDownloadUrl = (bundleId: string) =>
    bundleClient.value ? storeBundleDownloadUrl(bundleClient.value, bundleId) : undefined;

  /** The avatar URL of a user, or `undefined` while the store is offline. */
  const userAvatarUrl = (userId: string) =>
    client.value ? avatarUrl(client.value, userId) : undefined;

  const getUserByKey = async (userKey: string) => {
    try {
      return await client.value?.request(user.find, { public_key: userKey });
    } catch {
      return undefined;
    }
  };

  return toReactive({
    ...toRefs(store),
    client,
    profile,
    getUserByKey,
    searchBundles,
    downloadBundle,
    getBundle,
    getBundleVersions,
    uploadBundles,
    signBundle,
    deprecateBundle,
    bundleDownloadUrl,
    userAvatarUrl,
  });
}
