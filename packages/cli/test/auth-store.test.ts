import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createStoreWithAuthor, registerAccount, runCli, storeUrl } from "./support.js";

const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const otherUrl = "http://other.test";
const person = {
  email: "person@example.com",
  password: "A secure password 1!",
  username: "person",
};

/** An in-memory store (reachable as both `storeUrl` and `otherUrl`) and a config directory. */
async function setup() {
  const author = createStoreWithAuthor();
  cleanups.push(() => author.store.client.close());
  const configDir = await mkdtemp(join(tmpdir(), "ddf-cli-auth-"));
  const env = { DDF_TOOLS_CONFIG_DIR: configDir };
  const cli = (args: string[], options: Parameters<typeof runCli>[1] = {}) =>
    runCli(args, { fetch: author.fetch, ...options, env: { ...env, ...options.env } });
  const config = async () =>
    JSON.parse(await readFile(join(configDir, "config.json"), "utf8")) as {
      store?: { default?: string; accounts: Record<string, Record<string, unknown>> };
    };
  /** The permission bits of config.json; 0o600 on Windows, where they mean nothing. */
  const configMode = async () =>
    process.platform === "win32"
      ? 0o600
      : (await stat(join(configDir, "config.json"))).mode & 0o777;
  /** Saves the author's token for `url` with `auth login --store --token-stdin`. */
  const importToken = async (url = storeUrl, token = author.secret) => {
    const result = await cli(["auth", "login", "--store", "--token-stdin", "--url", url], {
      stdin: `${token}\n`,
    });
    expect(result.code, result.stderr).toBe(0);
  };
  return { ...author, configDir, env, cli, config, configMode, importToken };
}

// Signing in hashes passwords with argon2, which is slow when the whole suite runs.
describe("auth login --store", { timeout: 30_000 }, () => {
  it("signs in with email and password, and keeps only a named token", async () => {
    const { cli, config, configDir, store, fetch } = await setup();
    await registerAccount(fetch, person);

    const result = await cli(["auth", "login", "--store", "--url", storeUrl], {
      tty: true,
      answers: [person.email, person.password],
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.prompts.map(({ secret }) => secret)).toEqual([false, true]);
    expect(result.stderr).toContain("person");
    const saved = (await config()).store!;
    expect(saved.default).toBe(storeUrl);
    expect(saved.accounts[storeUrl]).toMatchObject({
      username: "person",
      token_name: "ddf-tools CLI on test-host",
    });
    expect(saved.accounts[storeUrl]!.token).toMatch(/^ddf_/);
    const file = await readFile(join(configDir, "config.json"), "utf8");
    expect(file).not.toContain(person.password);
    if (process.platform !== "win32") {
      expect((await stat(join(configDir, "config.json"))).mode & 0o777).toBe(0o600);
    }
    // The session is closed; only the token remains.
    expect(store.client.prepare("SELECT COUNT(*) AS n FROM sessions").get()).toEqual({ n: 0 });
    expect(
      store.client.prepare("SELECT name FROM api_tokens WHERE revoked_at IS NULL").all(),
    ).toContainEqual({ name: "ddf-tools CLI on test-host" });

    const account = await cli(["store", "account", "get", "--json"]);
    expect(account.code, account.stderr).toBe(0);
    expect(account.json()).toMatchObject({ username: "person" });
  });

  it("fails with code 3 on a wrong password and saves nothing", async () => {
    const { cli, configDir, fetch } = await setup();
    await registerAccount(fetch, person);

    const result = await cli(["auth", "login", "--store", "--url", storeUrl, "--json"], {
      tty: true,
      answers: [person.email, "not the password"],
    });

    expect(result.code).toBe(3);
    expect(result.error().error).toMatchObject({ kind: "store", code: "invalid_credentials" });
    await expect(stat(join(configDir, "config.json"))).rejects.toThrow();
  });

  it("needs --token-stdin without a terminal", async () => {
    const { cli } = await setup();

    const result = await cli(["auth", "login", "--store", "--json"]);

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({ kind: "usage", code: "terminal_required" });
    expect(result.error().error.hint).toContain("--token-stdin");
  });

  it("imports a token from stdin, checks it, and updates the account on a new login", async () => {
    const { cli, config, secret, store, fetch } = await setup();

    const first = await cli(["auth", "login", "--store", "--token-stdin", "--json"], {
      stdin: `${secret}\n`,
      env: { DDF_STORE_URL: `${storeUrl}/` },
    });

    expect(first.code, first.stderr).toBe(0);
    expect(first.json()).toEqual({
      url: storeUrl,
      username: "cli-author",
      token_name: null,
      token_prefix: secret.slice(0, 8),
    });
    expect((await config()).store!.accounts[storeUrl]!.token).toBe(secret);

    // A second token for the same store replaces the first.
    await registerAccount(fetch, person);
    const login = await cli(["auth", "login", "--store", "--url", storeUrl], {
      tty: true,
      answers: [person.email, person.password],
    });
    expect(login.code, login.stderr).toBe(0);
    const accounts = (await config()).store!.accounts;
    expect(Object.keys(accounts)).toEqual([storeUrl]);
    expect(accounts[storeUrl]).toMatchObject({ username: "person" });
    expect(store.client.prepare("SELECT COUNT(*) AS n FROM api_tokens").get()).toEqual({ n: 2 });
  });

  it("refuses a token the store rejects", async () => {
    const { cli, configDir } = await setup();

    const result = await cli(
      ["auth", "login", "--store", "--token-stdin", "--url", storeUrl, "--json"],
      { stdin: "ddf_wrong\n" },
    );

    expect(result.code).toBe(3);
    expect(result.error().error.hint).toContain("auth login --store");
    await expect(stat(join(configDir, "config.json"))).rejects.toThrow();
  });

  it("warns when DDF_STORE_TOKEN takes precedence over the saved account", async () => {
    const { cli, secret } = await setup();

    const result = await cli(["auth", "login", "--store", "--token-stdin", "--url", storeUrl], {
      stdin: secret,
      env: { DDF_STORE_TOKEN: secret },
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toMatch(/Warning: DDF_STORE_TOKEN/);
  });
});

describe("no secret on the command line", () => {
  const optionNames = (entry: Record<string, unknown>) =>
    ((entry.options as Array<{ name: string }> | undefined) ?? []).map((option) => option.name);

  async function leafCommands(cli: Awaited<ReturnType<typeof setup>>["cli"], path: string[]) {
    const entry = (await cli([...path, "--help", "--json"])).json() as Record<string, unknown>;
    const children = (entry.commands as Array<{ name: string }> | undefined) ?? [];
    if (children.length === 0) return [entry];
    const leaves: Array<Record<string, unknown>> = [];
    for (const child of children) leaves.push(...(await leafCommands(cli, [...path, child.name])));
    return leaves;
  }

  // It runs the CLI once per command of the tree (27 runs): on a slow or busy
  // machine that takes longer than the default 5 seconds.
  it(
    "has no --token, --password, --private-key or --api-key option under auth and store",
    {
      timeout: 20_000,
    },
    async () => {
      const { cli } = await setup();

      const leaves = [
        ...(await leafCommands(cli, ["auth"])),
        ...(await leafCommands(cli, ["store"])),
      ];

      expect(leaves.length).toBeGreaterThan(10);
      for (const leaf of leaves) {
        for (const name of optionNames(leaf)) {
          expect(name, String(leaf.command)).not.toMatch(
            /^--(token|password|private-key|api-key)$/,
          );
        }
      }
      const given = await cli(["auth", "login", "--store", "--token", "ddf_x", "--json"]);
      expect(given.code).toBe(2);
    },
  );
});

describe("auth list|status|switch|logout|token --store", () => {
  it("lists the saved accounts without any network call and without their tokens", async () => {
    const { cli, importToken, secret } = await setup();
    await importToken();
    await importToken(otherUrl);
    const calls: string[] = [];

    const result = await cli(["auth", "list", "--store", "--json"], {
      fetch: async (input) => {
        calls.push(input instanceof Request ? input.url : input.toString());
        throw new TypeError("offline");
      },
    });

    expect(result.code).toBe(0);
    expect(calls).toEqual([]);
    expect(result.stdout).not.toContain(secret);
    expect(result.json()).toEqual({
      store: [
        {
          url: storeUrl,
          source: "file",
          default: false,
          username: "cli-author",
          token_name: null,
          token_prefix: secret.slice(0, 8),
        },
        {
          url: otherUrl,
          source: "file",
          default: true,
          username: "cli-author",
          token_name: null,
          token_prefix: secret.slice(0, 8),
        },
      ],
    });
  });

  it("checks every account online, and fails only when the default one is invalid", async () => {
    const { cli, importToken, config, configDir, secret } = await setup();
    await importToken(otherUrl);
    await importToken(storeUrl);
    // Break the non-default account by hand.
    const saved = await config();
    saved.store!.accounts[otherUrl]!.token = "ddf_revoked";
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(configDir, "config.json"), JSON.stringify(saved));

    const ok = await cli(["auth", "status", "--store", "--json"]);

    expect(ok.code, ok.stderr).toBe(0);
    expect(ok.json()).toEqual({
      store: [
        {
          url: otherUrl,
          source: "file",
          default: false,
          token_name: null,
          token_prefix: "ddf_revo",
          status: "invalid",
          account: null,
          error: { code: "invalid_api_token", message: "The API token is invalid." },
        },
        {
          url: storeUrl,
          source: "file",
          default: true,
          token_name: null,
          token_prefix: secret.slice(0, 8),
          status: "ok",
          account: { username: "cli-author", email: "cli@example.com", is_contributor: false },
          error: null,
        },
      ],
    });

    const fromEnv = await cli(["auth", "status", "--store", "--json"], {
      env: { DDF_STORE_URL: storeUrl, DDF_STORE_TOKEN: "ddf_nope" },
    });
    expect(fromEnv.code).toBe(3);
    const entries = (fromEnv.json() as { store: Array<Record<string, unknown>> }).store;
    expect(entries[0]).toMatchObject({
      url: storeUrl,
      source: "env",
      default: true,
      status: "invalid",
    });
    expect(fromEnv.error().error).toMatchObject({ kind: "store", code: "invalid_api_token" });
  });

  it("succeeds with nothing to check when no store account is known", async () => {
    const { cli } = await setup();

    const json = await cli(["auth", "status", "--store", "--json"]);
    const human = await cli(["auth", "status", "--store"]);

    expect(json.code).toBe(0);
    expect(json.json()).toEqual({ store: [] });
    expect(human.code).toBe(0);
    expect(human.stderr).toContain("auth login --store");
  });

  it("treats the account saved for DDF_STORE_URL as the default one", async () => {
    const { cli, importToken } = await setup();
    await importToken(storeUrl);
    await importToken(otherUrl);

    const list = await cli(["auth", "list", "--store", "--json"], {
      env: { DDF_STORE_URL: storeUrl },
    });
    const logout = await cli(["auth", "logout", "--store", "--json"], {
      env: { DDF_STORE_URL: storeUrl },
    });

    const entries = (list.json() as { store: Array<{ url: string; default: boolean }> }).store;
    expect(entries.map(({ url, default: isDefault }) => [url, isDefault])).toEqual([
      [storeUrl, true],
      [otherUrl, false],
    ]);
    expect((logout.json() as { url: string }).url).toBe(storeUrl);
  });

  it("switches the default account", async () => {
    const { cli, importToken, config, configMode } = await setup();
    await importToken(storeUrl);
    await importToken(otherUrl);

    const result = await cli(["auth", "switch", "--store", "--url", storeUrl, "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toEqual({ url: storeUrl });
    expect((await config()).store!.default).toBe(storeUrl);
    expect(await configMode()).toBe(0o600);
    const unknown = await cli([
      "auth",
      "switch",
      "--store",
      "--url",
      "http://nowhere.test",
      "--json",
    ]);
    expect(unknown.code).toBe(4);
    expect(unknown.error().error).toMatchObject({ code: "account_not_found" });
  });

  it("logs out locally, says which token to revoke, and picks no new default", async () => {
    const { cli, importToken, config, configMode, secret } = await setup();
    await importToken(storeUrl);
    await importToken(otherUrl);

    // otherUrl is the default: logging it out leaves no default.
    const human = await cli(["auth", "logout", "--store"]);
    expect(human.code, human.stderr).toBe(0);
    expect(human.stderr).toContain(secret.slice(0, 8));
    expect(human.stderr).toContain("web interface");
    expect(human.stderr).toContain("auth switch --store");
    expect(await config()).toMatchObject({ store: { accounts: { [storeUrl]: {} } } });
    expect((await config()).store!.default).toBeUndefined();
    expect(Object.keys((await config()).store!.accounts)).toEqual([storeUrl]);
    expect(await configMode()).toBe(0o600);

    // Without a default, the official store is targeted, which has no account.
    const noDefault = await cli(["auth", "logout", "--store", "--json"]);
    expect(noDefault.code).toBe(4);
    expect(noDefault.error().error).toMatchObject({ code: "account_not_found" });

    const json = await cli(["auth", "logout", "--store", "--url", storeUrl, "--json"]);
    expect(json.code).toBe(0);
    expect(json.json()).toEqual({
      url: storeUrl,
      token_name: null,
      token_prefix: secret.slice(0, 8),
    });
    expect((await config()).store).toEqual({ accounts: {} });
  });

  it("prints the token on stdout only", async () => {
    const { cli, importToken, secret } = await setup();
    await importToken();

    const result = await cli(["auth", "token", "--store"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${secret}\n`);
    expect(result.stderr).toBe("");
    const none = await cli(["auth", "token", "--store", "--url", otherUrl, "--json"]);
    expect(none.code).toBe(3);
    expect(none.stdout).toBe("");
  });

  it("refuses to switch or log out the target DDF_STORE_TOKEN defines", async () => {
    const { cli, importToken, config } = await setup();
    await importToken(otherUrl);
    await importToken(storeUrl);
    const env = { DDF_STORE_TOKEN: "ddf_from_env" };

    const switched = await cli(["auth", "switch", "--store", "--url", storeUrl, "--json"], { env });
    const loggedOut = await cli(["auth", "logout", "--store", "--json"], { env });

    for (const result of [switched, loggedOut]) {
      expect(result.code).toBe(2);
      expect(result.error().error).toMatchObject({ kind: "usage", code: "credentials_from_env" });
      expect(result.error().error.hint).toContain("DDF_STORE_TOKEN");
    }
    const token = await cli(["auth", "token", "--store"], { env });
    expect(token.stdout).toBe("ddf_from_env\n");

    // Another saved account is not the target DDF_STORE_TOKEN defines.
    const other = await cli(["auth", "switch", "--store", "--url", otherUrl, "--json"], { env });
    expect(other.code, other.stderr).toBe(0);
    expect(other.stderr).toMatch(/Warning: DDF_STORE_TOKEN/);
    expect((await config()).store!.default).toBe(otherUrl);
    const loggedOutOther = await cli(["auth", "logout", "--store", "--url", storeUrl, "--json"], {
      env,
    });
    expect(loggedOutOther.code, loggedOutOther.stderr).toBe(0);
  });

  it("is blocked by --read-only for login and logout only", async () => {
    const { cli, importToken, secret } = await setup();
    await importToken();
    const readOnly = { DDF_READ_ONLY: "1" };

    const login = await cli(["auth", "login", "--store", "--token-stdin", "--json"], {
      stdin: secret,
      env: readOnly,
    });
    const logout = await cli(["--read-only", "auth", "logout", "--store", "--json"]);
    // Refused before the target is even chosen.
    const noTarget = await cli(["auth", "login", "--read-only", "--json"]);
    for (const result of [login, logout, noTarget]) {
      expect(result.code).toBe(2);
      expect(result.error().error).toMatchObject({ kind: "policy", code: "read_only" });
    }
    for (const args of [
      ["auth", "list", "--store"],
      ["auth", "status", "--store"],
      ["auth", "switch", "--store", "--url", storeUrl],
    ]) {
      const result = await cli([...args, "--read-only"]);
      expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
    }
  });

  it("acts on gateway profiles, not store accounts, without --store", async () => {
    const { cli, importToken } = await setup();
    await importToken();

    const result = await cli(["auth", "list", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toEqual({ gateway: [] });
  });
});

describe("store URL and token resolution", () => {
  it("picks the URL by flag, then DDF_STORE_URL, then the default account", async () => {
    const { cli, importToken, requests } = await setup();
    await importToken(otherUrl);
    const lastHost = () => requests.at(-1)?.host;

    await cli(["store", "health", "get"]);
    expect(lastHost()).toBe("other.test");
    await cli(["store", "health", "get"], { env: { DDF_STORE_URL: storeUrl } });
    expect(lastHost()).toBe("store.test");
    await cli(["store", "health", "get", "-s", "http://third.test"], {
      env: { DDF_STORE_URL: storeUrl },
    });
    expect(lastHost()).toBe("third.test");
  });

  it("sends DDF_STORE_TOKEN before the saved token, and nothing without either", async () => {
    const { cli, importToken, authorizations, secret } = await setup();

    await cli(["store", "health", "get", "-s", storeUrl]);
    expect(authorizations.at(-1)).toBeNull();
    await importToken();
    await cli(["store", "health", "get"]);
    expect(authorizations.at(-1)).toBe(`Bearer ${secret}`);
    await cli(["store", "health", "get"], { env: { DDF_STORE_TOKEN: "ddf_env" } });
    expect(authorizations.at(-1)).toBe("Bearer ddf_env");
  });
});
