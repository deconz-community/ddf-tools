import { z } from "zod";
import type { ConfigFile } from "../core/config";
import { CliError, ExitCode, usageError } from "../core/errors";

const accountSchema = z.looseObject({
  /** The store token, `ddf_…`. */
  token: z.string().min(1),
  username: z.string().nullable().optional(),
  /** The token's name on the store, when the CLI created it; `null` for an imported token. */
  token_name: z.string().nullable().optional(),
});

/** The `store` section of `config.json`: one account per store URL, and a default one. */
const sectionSchema = z.looseObject({
  default: z.string().optional(),
  accounts: z.record(z.string(), accountSchema).default({}),
});

export type StoreAccount = z.infer<typeof accountSchema>;
export type StoreAccounts = z.infer<typeof sectionSchema>;

/** What a store token is recognised by in the web interface, without revealing it. */
export function tokenPrefix(token: string): string {
  return token.slice(0, 8);
}

/** A store URL as accounts are keyed: origin and path, without a trailing slash. */
export function normalizeStoreUrl(url: string, source = "the store URL"): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw usageError(
      `Invalid store URL "${url}" in ${source}.`,
      "Give a full URL such as https://ddf.cryonet.io.",
      "invalid_url",
    );
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

function parse(data: unknown, file: string): StoreAccounts {
  const parsed = sectionSchema.safeParse(data ?? {});
  if (parsed.success) return parsed.data;
  throw new CliError({
    exitCode: ExitCode.failure,
    kind: "config",
    code: "invalid_config",
    message: `Invalid store accounts in ${file}.`,
    hint: `Fix the "store" section of ${file}, or delete it and sign in again.`,
  });
}

/** The saved store accounts; none without a config file. */
export async function readStoreAccounts(config: ConfigFile | undefined): Promise<StoreAccounts> {
  if (!config) return { accounts: {} };
  return parse((await config.read()).store, config.path);
}

/** Changes the saved store accounts and writes them back. */
export async function updateStoreAccounts(
  config: ConfigFile,
  change: (accounts: StoreAccounts) => StoreAccounts,
): Promise<StoreAccounts> {
  let next: StoreAccounts | undefined;
  await config.update((saved) => {
    next = change(parse(saved.store, config.path));
    return { ...saved, store: next };
  });
  return next!;
}
