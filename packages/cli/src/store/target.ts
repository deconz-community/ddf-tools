import type { CliRuntime } from "../core/runtime";
import { normalizeStoreUrl, type StoreAccount, type StoreAccounts } from "./accounts";
import { DEFAULT_STORE_URL } from "./url";

/** Where the store URL comes from. */
export type StoreUrlSource = "flag" | "env" | "account" | "default";
/** Where the store token comes from: `--store-token`, `DDF_STORE_TOKEN` or the saved account. */
export type StoreTokenSource = "flag" | "env" | "file";

/** How to get a store token, for hints and messages. */
export const SIGN_IN_ADVICE = "sign in with `ddf-tools auth login --store`, or set DDF_STORE_TOKEN";

/** The store a command talks to, and the token it sends if one is known. */
export interface StoreTarget {
  url: string;
  urlSource: StoreUrlSource;
  token?: string;
  tokenSource?: StoreTokenSource;
  /** The saved account for `url`, if any. */
  account?: StoreAccount;
}

/**
 * URL: flag > `DDF_STORE_URL` > default account > the official store.
 * Token: `DDF_STORE_TOKEN` > the account saved for that URL. A store without
 * a token is called anonymously.
 *
 * `--store-token` (`bundle`, `bulk uuid` and `upload`, until #177) keeps its
 * behaviour: it wins, and the saved accounts are not consulted at all.
 */
export function resolveStoreTarget(input: {
  url?: string;
  token?: string;
  env: CliRuntime["env"];
  accounts: StoreAccounts;
}): StoreTarget {
  const { env } = input;
  const accounts: StoreAccounts = input.token ? { accounts: {} } : input.accounts;
  const [given, urlSource, source]: [string, StoreUrlSource, string] = input.url
    ? [input.url, "flag", "--store-url"]
    : env.DDF_STORE_URL
      ? [env.DDF_STORE_URL, "env", "DDF_STORE_URL"]
      : accounts.default
        ? [accounts.default, "account", "the default store account"]
        : [DEFAULT_STORE_URL, "default", "the default store URL"];
  const url = normalizeStoreUrl(given, source);
  const account = accounts.accounts[url];
  const target: StoreTarget = { url, urlSource, ...(account ? { account } : {}) };
  if (input.token) return { ...target, token: input.token, tokenSource: "flag" };
  if (env.DDF_STORE_TOKEN) return { ...target, token: env.DDF_STORE_TOKEN, tokenSource: "env" };
  if (account) return { ...target, token: account.token, tokenSource: "file" };
  return target;
}
