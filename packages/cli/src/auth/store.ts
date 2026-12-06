import { account, ApiError, auth, token } from "@deconz-community/api-client/store";
import { Option } from "commander";
import { isVerbose } from "../core/context";
import { CliError, ExitCode, failureError, toFailure, usageError } from "../core/errors";
import { writeNotice, writeResult, writeWarning } from "../core/output";
import { canPrompt, readStdinSecret, type CliRuntime } from "../core/runtime";
import {
  normalizeStoreUrl,
  readStoreAccounts,
  tokenPrefix,
  updateStoreAccounts,
  type StoreAccounts,
} from "../store/accounts";
import { openStoreClient, STORE_HINTS } from "../store/group";
import { resolveStoreTarget, SIGN_IN_ADVICE, type StoreTokenSource } from "../store/target";
import { DEFAULT_STORE_URL } from "../store/url";
import type { AuthCall, AuthTarget } from "./command";

function urlOption() {
  return new Option(
    "--url <url>",
    `The store (default: DDF_STORE_URL, then the default store account, then ${DEFAULT_STORE_URL})`,
  );
}

/** A store token known to the CLI: from `DDF_STORE_TOKEN`, or saved by `login`. */
interface StoreCredential {
  url: string;
  source: StoreTokenSource;
  /** The credential store commands use without flags. */
  default: boolean;
  username: string | null;
  token_name: string | null;
  token_prefix: string;
  token: string;
}

/**
 * Every known credential: the `DDF_STORE_TOKEN` one first, then the saved
 * accounts. The default one is the one `store` commands resolve without flags.
 */
function credentialsOf(env: CliRuntime["env"], accounts: StoreAccounts): StoreCredential[] {
  const target = resolveStoreTarget({ env, accounts });
  const credentials: StoreCredential[] = [];
  if (target.tokenSource === "env") {
    credentials.push({
      url: target.url,
      source: "env",
      default: true,
      username: null,
      token_name: null,
      token_prefix: tokenPrefix(target.token!),
      token: target.token!,
    });
  }
  for (const [url, saved] of Object.entries(accounts.accounts)) {
    credentials.push({
      url,
      source: "file",
      default: target.tokenSource === "file" && url === target.url,
      username: saved.username ?? null,
      token_name: saved.token_name ?? null,
      token_prefix: tokenPrefix(saved.token),
      token: saved.token,
    });
  }
  return credentials;
}

/** A credential as `list` and `status` show it: never the token itself. */
function shown(credential: StoreCredential) {
  const { token: _, ...rest } = credential;
  return rest;
}

/** Refuses to act on the store account `DDF_STORE_TOKEN` defines. */
function assertNotEnvTarget(
  env: CliRuntime["env"],
  accounts: StoreAccounts,
  url: string,
  action: string,
) {
  const target = resolveStoreTarget({ env, accounts });
  if (target.tokenSource !== "env" || target.url !== url) return;
  throw usageError(
    `DDF_STORE_TOKEN sets the store account for ${url}: ${action} does not apply to it.`,
    "Unset DDF_STORE_TOKEN (and DDF_STORE_URL) to manage the saved store account.",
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
        : `To add one, ${SIGN_IN_ADVICE}.`,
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
async function signInWithPassword(runtime: CliRuntime, url: string, verbose: boolean) {
  if (!canPrompt(runtime)) {
    throw usageError(
      "Signing in with an email and a password needs a terminal.",
      "Pipe a store token created in the store's web interface into `ddf-tools auth login --store --token-stdin`, or set DDF_STORE_TOKEN.",
      "terminal_required",
    );
  }
  const email = (await runtime.prompt("Email: ")).trim();
  const password = await runtime.prompt("Password: ", { secret: true });
  const warn = (message: string) => writeWarning(runtime, message);
  const session = openStoreClient({
    baseUrl: url,
    fetch: withCookies(runtime.fetch),
    warn,
    verbose,
  });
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

/** Checks an imported token with `GET /v1/me`, which also gives the username. */
async function signInWithToken(runtime: CliRuntime, url: string, verbose: boolean) {
  const secret = await readStdinSecret(runtime, "--token-stdin");
  const client = openStoreClient({
    baseUrl: url,
    token: secret,
    fetch: runtime.fetch,
    warn: (message) => writeWarning(runtime, message),
    verbose,
  });
  const me = await client.request(account.get);
  return { token: secret, tokenName: null, username: me.username };
}

async function login({ context, command, format, option }: AuthCall) {
  const { runtime, config } = context;
  const verbose = isVerbose(command, runtime.env);
  // Only the URL is resolved here: the token is the one this login gets.
  const { url } = resolveStoreTarget({
    url: option<string>("url"),
    env: { DDF_STORE_URL: runtime.env.DDF_STORE_URL },
    accounts: await readStoreAccounts(config),
  });
  if (runtime.env.DDF_STORE_TOKEN) {
    writeWarning(
      runtime,
      "DDF_STORE_TOKEN is set: it takes precedence over the account saved by this login.",
    );
  }
  const signedIn = option<boolean>("tokenStdin")
    ? await signInWithToken(runtime, url, verbose)
    : await signInWithPassword(runtime, url, verbose);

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

async function list({ context, format }: AuthCall) {
  const { runtime } = context;
  const credentials = credentialsOf(runtime.env, await readStoreAccounts(context.config)).map(
    shown,
  );
  if (format === "json") writeResult(runtime, format, { store: credentials });
  else if (credentials.length === 0) writeNotice(runtime, `No store account: ${SIGN_IN_ADVICE}.`);
  else writeResult(runtime, format, credentials, { columns: LIST_COLUMNS });
}

/** One credential checked online with `GET /v1/me`. */
async function check(runtime: CliRuntime, credential: StoreCredential, verbose: boolean) {
  const client = openStoreClient({
    baseUrl: credential.url,
    token: credential.token,
    fetch: runtime.fetch,
    warn: (message) => writeWarning(runtime, message),
    verbose,
  });
  try {
    const me = await client.request(account.get);
    return {
      credential,
      status: "ok" as const,
      account: { username: me.username, email: me.email, is_contributor: me.is_contributor },
      failure: null,
    };
  } catch (error) {
    const unreachable = error instanceof ApiError && error.kind === "network";
    return {
      credential,
      status: unreachable ? ("unreachable" as const) : ("invalid" as const),
      account: null,
      failure: toFailure(error, STORE_HINTS),
    };
  }
}

/**
 * Checks every credential online. Fails only on the default one: invalid
 * (code 3 on a rejected token) or unreachable (code 5, as every network failure).
 */
async function status({ context, command, format }: AuthCall) {
  const { runtime } = context;
  const verbose = isVerbose(command, runtime.env);
  const credentials = credentialsOf(runtime.env, await readStoreAccounts(context.config));
  const checks = await Promise.all(
    credentials.map((credential) => check(runtime, credential, verbose)),
  );
  const report = checks.map(({ credential, status, account, failure }) => {
    const { username: _, ...rest } = shown(credential);
    return {
      ...rest,
      status,
      account,
      error: failure && { code: failure.code, message: failure.message },
    };
  });

  if (format === "json") writeResult(runtime, format, { store: report });
  else if (report.length === 0) writeNotice(runtime, `No store account: ${SIGN_IN_ADVICE}.`);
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

  const defaultCheck = checks.find(({ credential }) => credential.default);
  if (defaultCheck?.failure) {
    throw failureError({
      ...defaultCheck.failure,
      message: `The default store account (${defaultCheck.credential.url}) is ${defaultCheck.status}: ${defaultCheck.failure.message}`,
    });
  }
}

async function switchAccount({ context, format, option }: AuthCall) {
  const { runtime, config } = context;
  const accounts = await readStoreAccounts(config);
  const urlFlag = option<string>("url");
  if (!urlFlag) {
    throw usageError(
      "Give the store account to use by default with --url.",
      `Saved store accounts: ${Object.keys(accounts.accounts).join(", ") || "none"}.`,
      "url_required",
    );
  }
  const url = normalizeStoreUrl(urlFlag, "--url");
  assertNotEnvTarget(runtime.env, accounts, url, "auth switch");
  if (!accounts.accounts[url]) throw accountNotFound(url, accounts);
  await updateStoreAccounts(config, (saved) => ({ ...saved, default: url }));
  if (runtime.env.DDF_STORE_TOKEN) {
    writeWarning(runtime, "DDF_STORE_TOKEN is set: it is still sent instead of the saved token.");
  }
  if (format === "json") writeResult(runtime, format, { url });
  else writeNotice(runtime, `Default store account: ${url}.`);
}

async function logout({ context, format, option }: AuthCall) {
  const { runtime, config } = context;
  const accounts = await readStoreAccounts(config);
  const urlFlag = option<string>("url");
  const url = urlFlag
    ? normalizeStoreUrl(urlFlag, "--url")
    : resolveStoreTarget({ env: runtime.env, accounts }).url;
  assertNotEnvTarget(runtime.env, accounts, url, "auth logout");
  const saved = accounts.accounts[url];
  if (!saved) throw accountNotFound(url, accounts);

  let defaultRemoved = false;
  const remaining = await updateStoreAccounts(
    config,
    ({ default: current, accounts: all, ...rest }) => {
      const { [url]: _, ...others } = all;
      defaultRemoved = current === url;
      return { ...rest, ...(defaultRemoved ? {} : { default: current }), accounts: others };
    },
  );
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
  if (defaultRemoved && Object.keys(remaining.accounts).length > 0) {
    writeNotice(
      runtime,
      "No default store account any more: choose one with `ddf-tools auth switch --store --url <url>`.",
    );
  }
}

async function printToken({ context, format, option }: AuthCall) {
  const { runtime } = context;
  const target = resolveStoreTarget({
    url: option<string>("url"),
    env: runtime.env,
    accounts: await readStoreAccounts(context.config),
  });
  if (!target.token) {
    throw new CliError({
      exitCode: ExitCode.auth,
      kind: "auth",
      code: "not_signed_in",
      message: `No store token for ${target.url}.`,
      hint: `To get one, ${SIGN_IN_ADVICE}.`,
    });
  }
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
