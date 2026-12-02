import { account, ApiError, auth, token } from "@deconz-community/api-client/store";
import { Option } from "commander";
import { CliError, ExitCode, toFailure, usageError } from "../core/errors";
import { writeNotice, writeResult } from "../core/output";
import { canPrompt, readAll, type CliRuntime } from "../core/runtime";
import {
  normalizeStoreUrl,
  readStoreAccounts,
  tokenPrefix,
  updateStoreAccounts,
  type StoreAccounts,
} from "../store/accounts";
import { openStoreClient, STORE_HINTS } from "../store/group";
import { resolveStoreTarget } from "../store/target";
import { DEFAULT_STORE_URL } from "../store/url";
import type { AuthCall, AuthTarget } from "./command";

function urlOption() {
  return new Option(
    "--url <url>",
    `The store (default: DDF_STORE_URL, then the default store account, then ${DEFAULT_STORE_URL})`,
  );
}

/** A credential `list` and `status` show: never the token itself. */
interface Entry {
  url: string;
  source: "env" | "file";
  default: boolean;
  username: string | null;
  token_name: string | null;
  token_prefix: string;
  token: string;
}

/** The store `DDF_STORE_TOKEN` applies to, when it is set. */
function envTarget(env: CliRuntime["env"], accounts: StoreAccounts) {
  if (!env.DDF_STORE_TOKEN) return undefined;
  return { url: resolveStoreTarget({ env, accounts }).url, token: env.DDF_STORE_TOKEN };
}

function entriesOf(env: CliRuntime["env"], accounts: StoreAccounts): Entry[] {
  const fromEnv = envTarget(env, accounts);
  const entries: Entry[] = [];
  if (fromEnv) {
    entries.push({
      url: fromEnv.url,
      source: "env",
      default: true,
      username: null,
      token_name: null,
      token_prefix: tokenPrefix(fromEnv.token),
      token: fromEnv.token,
    });
  }
  for (const [url, saved] of Object.entries(accounts.accounts)) {
    entries.push({
      url,
      source: "file",
      default: !fromEnv && url === accounts.default,
      username: saved.username ?? null,
      token_name: saved.token_name ?? null,
      token_prefix: tokenPrefix(saved.token),
      token: saved.token,
    });
  }
  return entries;
}

function refuseEnvTarget(action: string) {
  return usageError(
    `DDF_STORE_TOKEN sets the store account of this shell: ${action} does not apply to it.`,
    "Unset DDF_STORE_TOKEN (and DDF_STORE_URL) to manage the saved store accounts.",
    "credentials_from_env",
  );
}

function accountNotFound(url: string, accounts: StoreAccounts) {
  const saved = Object.keys(accounts.accounts);
  return new CliError({
    exitCode: ExitCode.notFound,
    kind: "usage",
    code: "account_not_found",
    message: `No store account is saved for ${url}.`,
    hint:
      saved.length > 0
        ? `Saved store accounts: ${saved.join(", ")}.`
        : "Sign in with `ddf-tools auth login --store`.",
  });
}

function notSignedIn(message: string) {
  return new CliError({
    exitCode: ExitCode.auth,
    kind: "auth",
    code: "not_signed_in",
    message,
    hint: "Sign in with `ddf-tools auth login --store`, or set DDF_STORE_TOKEN.",
  });
}

/** A fetch that keeps the cookies the store sets, for the session `login` opens. */
function withCookies(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  const cookies = new Map<string, string>();
  return async (input, init) => {
    const request = new Request(input, init);
    if (cookies.size > 0) {
      request.headers.set(
        "cookie",
        [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    const response = await fetch(request);
    for (const header of response.headers.getSetCookie()) {
      const [pair = ""] = header.split(";");
      const index = pair.indexOf("=");
      if (index > 0) cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
    return response;
  };
}

/** Email and password → session → named token → session closed. Only the token is kept. */
async function signInWithPassword(runtime: CliRuntime, url: string, warn: (m: string) => void) {
  if (!canPrompt(runtime)) {
    throw usageError(
      "Signing in with an email and a password needs a terminal.",
      "Pipe a store token created in the store's web interface into `ddf-tools auth login --store --token-stdin`, or set DDF_STORE_TOKEN.",
      "terminal_required",
    );
  }
  const email = (await runtime.prompt("Email: ")).trim();
  const password = await runtime.prompt("Password: ", { secret: true });
  const session = openStoreClient({ baseUrl: url, fetch: withCookies(runtime.fetch), warn });
  const { user } = await session.request(auth.login, { email, password });
  try {
    const created = await session.request(token.create, {
      name: `ddf-tools CLI on ${runtime.hostname}`,
    });
    return { token: created.secret, tokenName: created.name, username: user.username };
  } finally {
    await session.request(auth.logout).catch(() => warn("the store session could not be closed."));
  }
}

async function login({ context, format, option }: AuthCall) {
  const { runtime, config } = context;
  const warn = (message: string) => writeNotice(runtime, `Warning: ${message}`);
  const accounts = await readStoreAccounts(config);
  // Only the URL is resolved here: the token is the one this login creates.
  const { url } = resolveStoreTarget({
    url: option<string>("url"),
    env: { DDF_STORE_URL: runtime.env.DDF_STORE_URL },
    accounts,
  });
  if (runtime.env.DDF_STORE_TOKEN) {
    warn("DDF_STORE_TOKEN is set: it takes precedence over the account saved by this login.");
  }

  let signedIn: { token: string; tokenName: string | null; username: string };
  if (option<boolean>("tokenStdin")) {
    const secret = (await readAll(runtime.stdin)).trim();
    if (!secret) {
      throw usageError(
        "--token-stdin read nothing from stdin.",
        "Pipe the token in: … | ddf-tools auth login --store --token-stdin",
        "empty_secret",
      );
    }
    // Checked before it is saved, which also gives the username.
    const client = openStoreClient({ baseUrl: url, token: secret, fetch: runtime.fetch, warn });
    const me = await client.request(account.get);
    signedIn = { token: secret, tokenName: null, username: me.username };
  } else {
    signedIn = await signInWithPassword(runtime, url, warn);
  }

  await updateStoreAccounts(config, (saved) => ({
    ...saved,
    default: url,
    accounts: {
      ...saved.accounts,
      [url]: { token: signedIn.token, username: signedIn.username, token_name: signedIn.tokenName },
    },
  }));
  const result = {
    url,
    username: signedIn.username,
    token_name: signedIn.tokenName,
    token_prefix: tokenPrefix(signedIn.token),
  };
  if (format === "json") writeResult(runtime, format, result);
  else {
    writeNotice(
      runtime,
      `Signed in to ${url} as ${signedIn.username}. Token ${result.token_prefix}… saved in ${config.path}.`,
    );
  }
}

const LIST_COLUMNS = ["url", "username", "token_prefix", "source", "default"];

function publicEntry(entry: Entry) {
  const { token: _, ...shown } = entry;
  return shown;
}

async function list({ context, format }: AuthCall) {
  const { runtime } = context;
  const entries = entriesOf(runtime.env, await readStoreAccounts(context.config)).map(publicEntry);
  if (format === "json") writeResult(runtime, format, { store: entries });
  else if (entries.length === 0) {
    writeNotice(runtime, "No store account. Sign in with `ddf-tools auth login --store`.");
  } else writeResult(runtime, format, entries, { columns: LIST_COLUMNS });
}

async function status({ context, format }: AuthCall) {
  const { runtime } = context;
  const entries = entriesOf(runtime.env, await readStoreAccounts(context.config));
  const checked = await Promise.all(
    entries.map(async (entry) => {
      const client = openStoreClient({
        baseUrl: entry.url,
        token: entry.token,
        fetch: runtime.fetch,
        warn: (message) => writeNotice(runtime, `Warning: ${message}`),
      });
      try {
        const me = await client.request(account.get);
        return {
          entry,
          status: "ok" as const,
          account: { username: me.username, email: me.email, is_contributor: me.is_contributor },
          failure: undefined,
        };
      } catch (error) {
        const unreachable = error instanceof ApiError && error.kind === "network";
        return {
          entry,
          status: unreachable ? ("unreachable" as const) : ("invalid" as const),
          account: null,
          failure: error,
        };
      }
    }),
  );
  const report = checked.map(({ entry, status, account, failure }) => {
    const { username: _, ...shown } = publicEntry(entry);
    return {
      ...shown,
      status,
      account,
      error:
        failure === undefined
          ? null
          : failure instanceof ApiError
            ? { code: failure.code ?? null, message: failure.message }
            : { code: null, message: failure instanceof Error ? failure.message : "Unknown error" },
    };
  });

  if (format === "json") writeResult(runtime, format, { store: report });
  else {
    for (const line of report) {
      const origin = line.source === "env" ? "DDF_STORE_TOKEN" : "saved";
      const mark = line.default ? " (default)" : "";
      const state =
        line.status === "ok"
          ? `signed in as ${line.account!.username}`
          : `${line.status}: ${line.error!.message}`;
      runtime.stdout.write(
        `${line.status === "ok" ? "✓" : "✗"} ${line.url}${mark}: ${state} (token ${line.token_prefix}…, ${origin})\n`,
      );
    }
  }

  const byDefault = checked.find(({ entry }) => entry.default);
  if (!byDefault) throw notSignedIn("No default store account.");
  if (byDefault.failure !== undefined) {
    const failure = toFailure(byDefault.failure, STORE_HINTS);
    throw new CliError({
      exitCode: failure.exitCode,
      kind: failure.kind,
      code: failure.code ?? undefined,
      message: `The default store account (${byDefault.entry.url}) is ${byDefault.status}: ${failure.message}`,
      hint: failure.hint ?? undefined,
    });
  }
}

async function switchAccount({ context, format, option }: AuthCall) {
  const { runtime, config } = context;
  if (runtime.env.DDF_STORE_TOKEN) throw refuseEnvTarget("auth switch");
  const accounts = await readStoreAccounts(config);
  const given = option<string>("url");
  if (!given) {
    throw usageError(
      "Give the store account to use by default with --url.",
      `Saved store accounts: ${Object.keys(accounts.accounts).join(", ") || "none"}.`,
      "url_required",
    );
  }
  const url = normalizeStoreUrl(given, "--url");
  if (!accounts.accounts[url]) throw accountNotFound(url, accounts);
  await updateStoreAccounts(config, (saved) => ({ ...saved, default: url }));
  if (format === "json") writeResult(runtime, format, { url });
  else writeNotice(runtime, `Default store account: ${url}.`);
}

async function logout({ context, format, option }: AuthCall) {
  const { runtime, config } = context;
  const accounts = await readStoreAccounts(config);
  const fromEnv = envTarget(runtime.env, accounts);
  const given = option<string>("url");
  const url = given ? normalizeStoreUrl(given, "--url") : (fromEnv?.url ?? accounts.default);
  if (fromEnv && url === fromEnv.url) throw refuseEnvTarget("auth logout");
  if (!url) throw notSignedIn("No default store account to sign out of.");
  const saved = accounts.accounts[url];
  if (!saved) throw accountNotFound(url, accounts);

  await updateStoreAccounts(config, ({ default: current, accounts: all, ...rest }) => {
    const { [url]: _, ...remaining } = all;
    const next = current === url ? Object.keys(remaining)[0] : current;
    return { ...rest, ...(next ? { default: next } : {}), accounts: remaining };
  });
  const result = {
    url,
    token_name: saved.token_name ?? null,
    token_prefix: tokenPrefix(saved.token),
  };
  if (format === "json") writeResult(runtime, format, result);
  const named = result.token_name ? ` ("${result.token_name}")` : "";
  writeNotice(
    runtime,
    `Signed out of ${url}. The token ${result.token_prefix}…${named} is still valid: revoke it in the store's web interface.`,
  );
}

async function printToken({ context, format, option }: AuthCall) {
  const { runtime } = context;
  const target = resolveStoreTarget({
    url: option<string>("url"),
    env: runtime.env,
    accounts: await readStoreAccounts(context.config),
  });
  if (!target.token) throw notSignedIn(`No store token for ${target.url}.`);
  if (format === "json") {
    writeResult(runtime, format, {
      url: target.url,
      source: target.tokenSource,
      token: target.token,
    });
  } else runtime.stdout.write(`${target.token}\n`);
}

/** `auth … --store`: store accounts, one per store URL, with a default one. */
export const storeAuthTarget: AuthTarget = {
  flag: "store",
  description: "Act on store accounts",
  options: {
    login: () => [
      urlOption(),
      new Option(
        "--token-stdin",
        "Read an existing store token from stdin instead of signing in with email and password",
      ),
    ],
    switch: () => [urlOption()],
    logout: () => [urlOption()],
    token: () => [urlOption()],
  },
  verbs: { login, list, status, switch: switchAccount, logout, token: printToken },
  hints: STORE_HINTS,
};
