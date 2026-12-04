import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  FAKE_API_KEY,
  MINIMAL_BRIDGE_ID,
  fakeNetwork,
  gatewayAt,
  gatewaySetup,
} from "./gateway-support.js";

const gwUrl = "http://192.0.2.10";

/** The JSON error on the last line of stderr, after the notices. */
const lastError = (stderr: string) =>
  (JSON.parse(stderr.trim().split("\n").at(-1)!) as { error: Record<string, unknown> }).error;

describe("auth login (gateway)", () => {
  it("imports an API key from stdin into a profile named after the gateway", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli, config, configMode, isWindows } = await gatewaySetup(fakeNetwork([gateway]).fetch);

    const result = await cli(["auth", "login", "--url", gwUrl, "--api-key-stdin", "--json"], {
      stdin: `${FAKE_API_KEY}\n`,
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toEqual({
      profile: "phoscon-gw",
      bridge_id: MINIMAL_BRIDGE_ID,
      url: gwUrl,
      name: "Phoscon-GW",
      api_key_prefix: FAKE_API_KEY.slice(0, 4),
    });
    expect((await config()).gateway).toEqual({
      default: "phoscon-gw",
      profiles: {
        "phoscon-gw": { bridge_id: MINIMAL_BRIDGE_ID, url: gwUrl, api_key: FAKE_API_KEY },
      },
    });
    if (!isWindows) expect(await configMode()).toBe(0o600);
  });

  it("waits for the gateway to be unlocked, retrying every 2 s, with devicetype ddf-tools#<hostname>", async () => {
    const gateway = gatewayAt(gwUrl);
    const network = fakeNetwork([gateway]);
    const { cli, config } = await gatewaySetup(network.fetch);

    const result = await cli(["auth", "login", "--url", gwUrl, "--json"], {
      onSleep: (_ms, count) => count === 3 && gateway.unlock(),
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.sleeps).toEqual([2000, 2000, 2000]);
    expect(result.stderr).toContain("Authenticate app");
    expect(result.stdout).not.toContain("Authenticate app");
    const created = network.requests.filter(
      (r) => r.method === "POST" && new URL(r.url).pathname === "/api",
    );
    expect(created).toHaveLength(4);
    expect(await created[3]!.json()).toEqual({ devicetype: "ddf-tools#test-host" });
    const key = (await config()).gateway!.profiles["phoscon-gw"]!.api_key as string;
    expect(gateway.plugin.get("/config")).toMatchObject({
      whitelist: { [key]: { name: "ddf-tools#test-host" } },
    });
  });

  it("gives up after 60 s with code 3 and a hint", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli, configDir } = await gatewaySetup(fakeNetwork([gateway]).fetch);

    const result = await cli(["auth", "login", "--url", gwUrl, "--json"]);

    expect(result.code).toBe(3);
    expect(result.sleeps).toHaveLength(30);
    expect(result.sleeps.every((ms) => ms === 2000)).toBe(true);
    expect(result.stderr.split("\n")[0]).toContain("Authenticate app");
    expect(lastError(result.stderr)).toMatchObject({
      kind: "auth",
      code: "gateway_locked",
      hint: expect.stringContaining("Authenticate app"),
    });
    await expect(stat(join(configDir, "config.json"))).rejects.toThrow();
  });

  it("gets a key with the Phoscon password from stdin", async () => {
    const gateway = gatewayAt(gwUrl, { keys: { password: "s3cret" } });
    const network = fakeNetwork([gateway]);
    const { cli, configText } = await gatewaySetup(network.fetch);

    const result = await cli(["auth", "login", "--url", gwUrl, "--password-stdin"], {
      stdin: "s3cret\n",
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.sleeps).toEqual([]);
    expect(result.stderr).toContain('Profile "phoscon-gw"');
    expect(await configText()).not.toContain("s3cret");
    const created = network.requests.find((r) => r.method === "POST");
    expect(created!.headers.get("authorization")).toBe(`Basic ${btoa("delight:s3cret")}`);
  });

  it("asks for the Phoscon password on a terminal, and fails with code 3 when it is wrong", async () => {
    const gateway = gatewayAt(gwUrl, { keys: { password: "s3cret" } });
    const { cli } = await gatewaySetup(fakeNetwork([gateway]).fetch);

    const ok = await cli(["auth", "login", "--url", gwUrl], { tty: true, answers: ["s3cret"] });
    const wrong = await cli(["auth", "login", "--url", gwUrl, "--json"], {
      tty: true,
      answers: ["nope"],
    });

    expect(ok.code, ok.stderr).toBe(0);
    expect(ok.prompts).toEqual([{ message: expect.stringContaining("password"), secret: true }]);
    expect(wrong.code).toBe(3);
    expect(wrong.error().error).toMatchObject({ kind: "auth", code: "invalid_password" });
    expect(wrong.sleeps).toEqual([]);
  });

  it("unlocks instead when the password prompt is left empty", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli } = await gatewaySetup(fakeNetwork([gateway]).fetch);

    const result = await cli(["auth", "login", "--url", gwUrl], {
      tty: true,
      answers: [""],
      onSleep: () => gateway.unlock(),
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.sleeps).toEqual([2000]);
  });

  it("refuses an imported key the gateway rejects, with code 3", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli } = await gatewaySetup(fakeNetwork([gateway]).fetch);

    const result = await cli(["auth", "login", "--url", gwUrl, "--api-key-stdin", "--json"], {
      stdin: "0123456789",
    });

    expect(result.code).toBe(3);
    expect(result.error().error).toMatchObject({ kind: "auth", code: "invalid_api_key" });
  });

  it("fails with code 5 when nothing answers at the URL", async () => {
    const { cli } = await gatewaySetup(fakeNetwork([]).fetch);

    const result = await cli(["auth", "login", "--url", gwUrl, "--api-key-stdin", "--json"], {
      stdin: FAKE_API_KEY,
    });

    expect(result.code).toBe(5);
    expect(result.error().error).toMatchObject({ kind: "network", code: "gateway_unreachable" });
  });

  it("needs --url without a terminal: code 2 and a hint, without searching", async () => {
    const { cli } = await gatewaySetup(fakeNetwork([]).fetch);

    const result = await cli(["auth", "login", "--json"]);

    expect(result.code).toBe(2);
    expect(result.error().error).toMatchObject({
      kind: "usage",
      code: "url_required",
      hint: expect.stringContaining("--url"),
    });
    expect(result.ssdpSearches).toEqual([]);
  });

  it("updates the profile of the same gateway on a second login, and keeps its name", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli, config } = await gatewaySetup(fakeNetwork([gateway]).fetch);
    const moved = "http://192.0.2.99:8080";
    const elsewhere = { ...gateway, url: moved };
    const first = await cli(
      ["auth", "login", "--url", gwUrl, "--name", "home", "--api-key-stdin"],
      {
        stdin: FAKE_API_KEY,
      },
    );

    const second = await cli(["auth", "login", "--url", moved, "--api-key-stdin", "--json"], {
      stdin: FAKE_API_KEY,
      fetch: fakeNetwork([elsewhere]).fetch,
    });

    expect(first.code, first.stderr).toBe(0);
    expect(second.code, second.stderr).toBe(0);
    expect(second.json()).toMatchObject({ profile: "home", url: moved });
    expect((await config()).gateway).toEqual({
      default: "home",
      profiles: { home: { bridge_id: MINIMAL_BRIDGE_ID, url: moved, api_key: FAKE_API_KEY } },
    });
  });

  it("refuses a profile name that belongs to another bridge ID, and says what to do", async () => {
    const first = gatewayAt(gwUrl);
    const other = gatewayAt("http://192.0.2.20", { bridgeId: "00212EFFFF000002" });
    const { cli, config } = await gatewaySetup(fakeNetwork([first, other]).fetch);
    await cli(["auth", "login", "--url", gwUrl, "--api-key-stdin"], { stdin: FAKE_API_KEY });

    const sameSlug = await cli(["auth", "login", "--url", other.url, "--api-key-stdin", "--json"], {
      stdin: FAKE_API_KEY,
    });
    const named = await cli(
      ["auth", "login", "--url", other.url, "--name", "phoscon-gw", "--api-key-stdin", "--json"],
      { stdin: FAKE_API_KEY },
    );
    const renamed = await cli(
      ["auth", "login", "--url", other.url, "--name", "attic", "--api-key-stdin", "--json"],
      { stdin: FAKE_API_KEY },
    );

    for (const failed of [sameSlug, named]) {
      expect(failed.code).toBe(2);
      expect(failed.error().error).toMatchObject({
        code: "bridge_id_mismatch",
        hint: expect.stringContaining("--name"),
      });
    }
    expect(renamed.code, renamed.stderr).toBe(0);
    expect(Object.keys((await config()).gateway!.profiles)).toEqual(["phoscon-gw", "attic"]);
  });

  it("warns, without failing, when the environment sets the gateway", async () => {
    const gateway = gatewayAt(gwUrl);
    const { cli } = await gatewaySetup(fakeNetwork([gateway]).fetch);

    const result = await cli(["auth", "login", "--url", gwUrl, "--api-key-stdin"], {
      stdin: FAKE_API_KEY,
      env: { DDF_GATEWAY_URL: gwUrl, DDF_GATEWAY_API_KEY: FAKE_API_KEY },
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain("Warning: DDF_GATEWAY_URL and DDF_GATEWAY_API_KEY are set");
  });
});

describe("auth login (gateway) discovery", () => {
  const phoscon = "https://phoscon.de/discover";

  it("searches by SSDP for 3 s, then probes the local URLs, then lets the human choose", async () => {
    const found = gatewayAt("http://192.0.2.30:80", {
      bridgeId: "00212EFFFF000003",
      name: "Attic",
    });
    const local = gatewayAt("http://localhost:8080");
    const network = fakeNetwork([found, local]);
    const { cli, config } = await gatewaySetup(network.fetch);

    const result = await cli(["auth", "login", "--api-key-stdin"], {
      tty: { stdin: true, stdout: true, stderr: true },
      stdin: FAKE_API_KEY,
      ssdp: [
        { bridgeId: found.bridgeId, url: found.url, location: `${found.url}/description.xml` },
      ],
      answers: ["2"],
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.ssdpSearches).toEqual([3000]);
    expect(result.stderr).toMatch(/1\) Attic .*192\.0\.2\.30.*\n.*2\) Phoscon-GW .*localhost:8080/);
    expect(network.requests.map((r) => new URL(r.url).origin)).toEqual(
      expect.arrayContaining([
        "http://localhost",
        "http://homeassistant.local:40850",
        "http://core-deconz.local.hass.io:40850",
      ]),
    );
    expect(network.requests.some((r) => r.url.startsWith(phoscon))).toBe(false);
    expect((await config()).gateway!.profiles["phoscon-gw"]).toMatchObject({
      url: "http://localhost:8080",
    });
  });

  it("asks Phoscon only with --phoscon, and only as a hint to probe", async () => {
    const remote = gatewayAt("http://192.0.2.40:8080", {
      bridgeId: "00212EFFFF000004",
      name: "Shed",
    });
    const network = fakeNetwork([remote], {
      [phoscon]: () =>
        Response.json([
          {
            id: remote.bridgeId,
            internalipaddress: "192.0.2.40",
            internalport: 8080,
            name: "Shed",
            macaddress: remote.bridgeId,
          },
          {
            id: "00212EFFFF000009",
            internalipaddress: "192.0.2.41",
            internalport: 80,
            name: "Gone",
          },
        ]),
    });
    const { cli } = await gatewaySetup(network.fetch);

    const result = await cli(["auth", "login", "--phoscon", "--api-key-stdin", "--json"], {
      tty: true,
      stdin: FAKE_API_KEY,
      answers: [""],
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toMatchObject({ profile: "shed", url: "http://192.0.2.40:8080" });
    expect(result.stderr).toContain("1) Shed");
    expect(result.stderr).not.toContain("Gone");
  });

  it("only warns when Phoscon fails (502 or an unknown body)", async () => {
    for (const answer of [
      () => new Response("Bad gateway", { status: 502 }),
      () => Response.json({ unexpected: true }),
    ]) {
      const local = gatewayAt("http://localhost:80");
      const { cli } = await gatewaySetup(fakeNetwork([local], { [phoscon]: answer }).fetch);

      const result = await cli(["auth", "login", "--phoscon", "--api-key-stdin"], {
        tty: true,
        stdin: FAKE_API_KEY,
        answers: ["1"],
      });

      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toContain("Warning: Phoscon discovery failed");
    }
  });

  it("fails with code 4 when no gateway is found", async () => {
    const { cli } = await gatewaySetup(fakeNetwork([]).fetch);

    const result = await cli(["auth", "login", "--json"], { tty: true });

    expect(result.code).toBe(4);
    expect(lastError(result.stderr)).toMatchObject({
      code: "no_gateway_found",
      hint: expect.stringContaining("--phoscon"),
    });
  });
});

/** Two saved gateway profiles (`home`, the default, and `attic`) and a store account. */
async function withProfiles() {
  const home = gatewayAt(gwUrl);
  const attic = gatewayAt("http://192.0.2.20", { bridgeId: "00212EFFFF000002", name: "Attic" });
  const network = fakeNetwork([home, attic]);
  const setup = await gatewaySetup(network.fetch);
  for (const [gateway, name] of [
    [attic, "attic"],
    [home, "home"],
  ] as const) {
    const login = await setup.cli(
      ["auth", "login", "--url", gateway.url, "--name", name, "--api-key-stdin"],
      { stdin: FAKE_API_KEY },
    );
    expect(login.code, login.stderr).toBe(0);
  }
  await writeStoreAccount(setup.configDir);
  network.requests.length = 0;
  return { ...setup, home, attic, network };
}

/** Adds a store account next to the gateway profiles, as `auth login --store` saves it. */
async function writeStoreAccount(configDir: string) {
  const file = join(configDir, "config.json");
  const saved = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  saved.store = {
    default: "http://store.test",
    accounts: { "http://store.test": { token: "ddf_store_token", username: "someone" } },
  };
  await writeFile(file, JSON.stringify(saved));
}

describe("auth list (gateway)", () => {
  it("lists the profiles and the environment's gateway without any request", async () => {
    const { cli, network } = await withProfiles();

    const result = await cli(["auth", "list", "--json"], {
      env: { DDF_GATEWAY_URL: "http://192.0.2.50/", DDF_GATEWAY_API_KEY: "ENVKEY0000" },
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toEqual({
      gateway: [
        {
          profile: null,
          bridge_id: null,
          url: "http://192.0.2.50",
          api_key_prefix: "ENVK",
          url_source: "env",
          api_key_source: "env",
          default: true,
        },
        {
          profile: "attic",
          bridge_id: "00212EFFFF000002",
          url: "http://192.0.2.20",
          api_key_prefix: "FAKE",
          url_source: "file",
          api_key_source: "file",
          default: false,
        },
        {
          profile: "home",
          bridge_id: MINIMAL_BRIDGE_ID,
          url: gwUrl,
          api_key_prefix: "FAKE",
          url_source: "file",
          api_key_source: "file",
          default: false,
        },
      ],
    });
    expect(result.stdout).not.toContain(FAKE_API_KEY);
    expect(network.requests).toEqual([]);
  });

  it("keeps the default gateway profile and the default store account apart", async () => {
    const { cli, config } = await withProfiles();

    const gateway = await cli(["auth", "list", "--json"]);
    const store = await cli(["auth", "list", "--store", "--json"]);
    const switched = await cli(["auth", "switch", "-g", "attic"]);

    expect(gateway.json()).toMatchObject({
      gateway: [
        { profile: "attic", default: false },
        { profile: "home", default: true },
      ],
    });
    expect(store.json()).toMatchObject({ store: [{ url: "http://store.test", default: true }] });
    expect(switched.code, switched.stderr).toBe(0);
    expect(await config()).toMatchObject({
      gateway: { default: "attic" },
      store: { default: "http://store.test" },
    });
  });
});

describe("auth status (gateway)", () => {
  it("reports ok with the versions and where each identifier comes from", async () => {
    const { cli } = await withProfiles();

    const result = await cli(["auth", "status", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    const [attic, home] = (result.json() as { gateway: Array<Record<string, unknown>> }).gateway;
    expect(home).toEqual({
      profile: "home",
      bridge_id: MINIMAL_BRIDGE_ID,
      url: gwUrl,
      api_key_prefix: "FAKE",
      url_source: "file",
      api_key_source: "file",
      default: true,
      status: "ok",
      gateway: {
        name: "Phoscon-GW",
        bridge_id: MINIMAL_BRIDGE_ID,
        swversion: "2.28.1",
        apiversion: "1.16.0",
        datastoreversion: "93",
        fwversion: expect.any(String),
      },
      error: null,
    });
    expect(attic).toMatchObject({ profile: "attic", status: "ok", default: false });
  });

  it("reports invalid_api_key, bridge_id_mismatch and unreachable; fails only on the default", async () => {
    const { cli, home, attic, configDir } = await withProfiles();
    // `attic` now answers with another bridge ID; `home` revoked the key; a third is gone.
    const swapped = { ...gatewayAt(attic.url, { bridgeId: "00212EFFFF0000FF" }) };
    home.plugin.removeApiKey(FAKE_API_KEY);
    const file = join(configDir, "config.json");
    const saved = JSON.parse(await readFile(file, "utf8"));
    saved.gateway.profiles.gone = {
      bridge_id: "00212EFFFF000077",
      url: "http://192.0.2.77",
      api_key: FAKE_API_KEY,
    };
    await writeFile(file, JSON.stringify(saved));
    const fetch = fakeNetwork([home, swapped]).fetch;

    const result = await cli(["auth", "status", "--json"], { fetch });
    const switched = await cli(["auth", "switch", "-g", "gone"]);
    const unreachable = await cli(["auth", "status", "--json"], { fetch });
    await cli(["auth", "switch", "-g", "attic"]);
    const mismatch = await cli(["auth", "status", "--json"], { fetch });

    const statuses = (r: typeof result) =>
      Object.fromEntries(
        (r.json() as { gateway: Array<{ profile: string; status: string }> }).gateway.map(
          ({ profile, status }) => [profile, status],
        ),
      );
    expect(statuses(result)).toEqual({
      attic: "bridge_id_mismatch",
      home: "invalid_api_key",
      gone: "unreachable",
    });
    expect(result.code).toBe(3);
    expect(lastError(result.stderr)).toMatchObject({ kind: "auth", code: "invalid_api_key" });
    expect(switched.code).toBe(0);
    expect(unreachable.code).toBe(5);
    expect(lastError(unreachable.stderr)).toMatchObject({ code: "gateway_unreachable" });
    expect(mismatch.code).toBe(4);
    expect(lastError(mismatch.stderr)).toMatchObject({ code: "bridge_id_mismatch" });
  });

  it("exits 0 with only failing non-default profiles", async () => {
    const { cli, attic, home } = await withProfiles();
    attic.plugin.removeApiKey(FAKE_API_KEY);

    const result = await cli(["auth", "status"], { fetch: fakeNetwork([home, attic]).fetch });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/✗ attic .*invalid_api_key/);
    expect(result.stdout).toMatch(/✓ home \(default\) .*Phoscon-GW, deCONZ 2\.28\.1/);
  });
});

describe("auth token (gateway)", () => {
  it("prints the API key of the selected gateway: flag > env > file", async () => {
    const { cli } = await withProfiles();
    const env = { DDF_GATEWAY_URL: "http://192.0.2.50", DDF_GATEWAY_API_KEY: "ENVKEY0000" };

    const file = await cli(["auth", "token"]);
    const fromEnv = await cli(["auth", "token"], { env });
    const named = await cli(["auth", "token", "--json"], { env: { DDF_GATEWAY: "attic" } });
    const flag = await cli(["auth", "token", "-g", "home", "--json"], {
      env: { ...env, DDF_GATEWAY: "attic" },
    });
    const root = await cli(["-g", "attic", "auth", "token", "--json"], { env });

    expect(file).toMatchObject({ code: 0, stdout: `${FAKE_API_KEY}\n` });
    expect(fromEnv).toMatchObject({ code: 0, stdout: "ENVKEY0000\n" });
    expect(named.json()).toEqual({
      profile: "attic",
      url: "http://192.0.2.20",
      source: "file",
      api_key: FAKE_API_KEY,
    });
    expect(flag.json()).toMatchObject({ profile: "home" });
    expect(root.json()).toMatchObject({ profile: "attic" });
  });

  it("refuses DDF_GATEWAY_URL without DDF_GATEWAY_API_KEY, and the reverse, with code 2", async () => {
    const { cli } = await withProfiles();

    for (const env of [{ DDF_GATEWAY_URL: gwUrl }, { DDF_GATEWAY_API_KEY: "ENVKEY0000" }]) {
      const result = await cli(["auth", "token", "--json"], { env });
      expect(result.code).toBe(2);
      expect(result.error().error).toMatchObject({ code: "incomplete_gateway_env" });
    }
  });

  it("fails with code 4 for an unknown profile, and code 3 without any gateway", async () => {
    const { cli } = await withProfiles();
    const empty = await gatewaySetup(fakeNetwork([]).fetch);

    const unknown = await cli(["auth", "token", "-g", "nope", "--json"]);
    const none = await empty.cli(["auth", "token", "--json"]);

    expect(unknown.code).toBe(4);
    expect(unknown.error().error).toMatchObject({
      code: "profile_not_found",
      hint: expect.stringContaining("attic, home"),
    });
    expect(none.code).toBe(3);
    expect(none.error().error).toMatchObject({ hint: expect.stringContaining("auth login") });
  });
});

describe("auth switch and logout (gateway)", () => {
  it("never writes the environment's gateway to config.json", async () => {
    const { cli, configText } = await withProfiles();
    const env = { DDF_GATEWAY_URL: "http://192.0.2.50", DDF_GATEWAY_API_KEY: "ENVKEY0000" };

    await cli(["auth", "switch", "-g", "attic"], { env });
    await cli(["auth", "logout", "-g", "attic", "--local-only"], { env });

    expect(await configText()).not.toContain("ENVKEY0000");
    expect(await configText()).not.toContain("192.0.2.50");
  });

  it("refuses to act on a gateway the environment chose", async () => {
    const { cli, config } = await withProfiles();

    for (const env of [
      { DDF_GATEWAY_URL: gwUrl, DDF_GATEWAY_API_KEY: FAKE_API_KEY },
      { DDF_GATEWAY: "attic" },
    ]) {
      for (const verb of ["switch", "logout"]) {
        const result = await cli(["auth", verb, "--json"], { env });
        expect(result.code, `${verb} ${JSON.stringify(env)}`).toBe(2);
        expect(result.error().error).toMatchObject({ code: "credentials_from_env" });
      }
    }
    expect(Object.keys((await config()).gateway!.profiles)).toEqual(["attic", "home"]);
  });

  it("logout revokes the key on the gateway, then removes the profile", async () => {
    const { cli, config, home } = await withProfiles();
    // A key the gateway lists in its whitelist, so its revocation shows.
    const key = "A0B1C2D001";
    home.plugin.addApiKey(key);
    const whitelist = () =>
      (home.plugin.get("/config") as { whitelist: Record<string, unknown> }).whitelist;
    whitelist()[key] = { name: "ddf-tools#test-host" };
    const login = await cli(["auth", "login", "--url", gwUrl, "--api-key-stdin"], { stdin: key });
    expect(login.code, login.stderr).toBe(0);

    const result = await cli(["auth", "logout", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toEqual({
      profile: "home",
      bridge_id: MINIMAL_BRIDGE_ID,
      url: gwUrl,
      revoked: true,
    });
    expect(whitelist()).not.toHaveProperty(key);
    expect((await config()).gateway).toEqual({
      profiles: { attic: expect.any(Object) },
    });
    expect(result.stderr).toContain("auth switch -g <profile>");
  });

  it("logout --local-only does not contact the gateway", async () => {
    const { cli, config, network } = await withProfiles();

    const result = await cli(["auth", "logout", "-g", "attic", "--local-only", "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toMatchObject({ profile: "attic", revoked: false });
    expect(network.requests).toEqual([]);
    expect(Object.keys((await config()).gateway!.profiles)).toEqual(["home"]);
  });

  it("logout removes the profile and warns when the gateway is unreachable", async () => {
    const { cli, config } = await withProfiles();

    const result = await cli(["auth", "logout", "-g", "attic", "--json"], {
      fetch: fakeNetwork([]).fetch,
    });

    expect(result.code, result.stderr).toBe(0);
    expect(result.json()).toMatchObject({ profile: "attic", revoked: false });
    expect(result.stderr).toContain("Warning: the key could not be revoked");
    expect(Object.keys((await config()).gateway!.profiles)).toEqual(["home"]);
  });
});

describe("auth (gateway) policies", () => {
  it("--read-only and DDF_READ_ONLY block login and logout, not list, switch or status", async () => {
    const { cli, network } = await withProfiles();

    for (const [args, env] of [
      [["auth", "login", "--url", gwUrl, "--api-key-stdin", "--read-only"], {}],
      [["auth", "logout", "-g", "attic"], { DDF_READ_ONLY: "1" }],
    ] as const) {
      const result = await cli([...args, "--json"], { env, stdin: FAKE_API_KEY });
      expect(result.code).toBe(2);
      expect(result.error().error).toMatchObject({
        kind: "policy",
        code: "read_only",
        hint: expect.any(String),
      });
    }
    expect(network.requests).toEqual([]);
    for (const args of [
      ["auth", "list"],
      ["auth", "switch", "-g", "attic"],
      ["auth", "status"],
    ]) {
      const result = await cli([...args, "--read-only"]);
      expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
    }
  });

  it("takes no secret as an argument", async () => {
    const { cli } = await gatewaySetup(fakeNetwork([]).fetch);

    for (const verb of ["login", "list", "status", "switch", "logout", "token"]) {
      const help = await cli(["--json", "auth", verb, "--help"]);
      const entry = help.json() as { options: Array<{ name: string; flags: string }> };
      for (const option of entry.options) {
        expect(option.name, `auth ${verb} ${option.flags}`).not.toMatch(
          /^--(api-key|password|token|secret|key)$|^--with-/,
        );
        if (/key|password|token|secret/.test(option.name)) {
          expect(option.flags, `auth ${verb} ${option.flags}`).not.toContain("<");
        }
      }
    }
  });
});
