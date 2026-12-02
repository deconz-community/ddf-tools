import type { CliRuntime } from "../core/runtime";

/** The official DDF store. */
export const DEFAULT_STORE_URL = "https://ddf.cryonet.io";

/** The store a command talks to: `-s, --store-url` > `DDF_STORE_URL` > the official store. */
export function resolveStoreUrl(flag: string | undefined, env: CliRuntime["env"]): string {
  return flag || env.DDF_STORE_URL || DEFAULT_STORE_URL;
}
