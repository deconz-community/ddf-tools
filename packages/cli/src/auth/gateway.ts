import {
  ApiError,
  config as configEndpoints,
  createApiKey,
  createGatewayClient,
  discoverPhoscon,
  findGateway,
  type FindGatewayResult,
} from "@deconz-community/api-client/gateway";
import { Option } from "commander";
import { CliError, ExitCode, usageError } from "../core/errors";
import { writeNotice, writeResult, writeWarning } from "../core/output";
import { canPrompt, readStdinSecret, type CliRuntime } from "../core/runtime";
import {
  apiKeyPrefix,
  normalizeGatewayUrl,
  normalizeWebsocketUrl,
  readGatewayProfiles,
  slugify,
  updateGatewayProfiles,
  type GatewayProfiles,
} from "../gateway/profiles";
import {
  GATEWAY_HINTS,
  GATEWAY_LOGIN_ADVICE,
  gatewayOption,
  resolveGatewayTarget,
  type GatewayTarget,
} from "../gateway/target";
import type { AuthCall, AuthTarget } from "./command";

/**
 * Where `auth login` looks for a gateway when no URL is given, after SSDP: a
 * gateway on this machine (deCONZ on port 80 or 8080), and the deCONZ add-on of
 * Home Assistant.
 */
export const LOCAL_GATEWAY_URLS = [
  "http://localhost:80",
  "http://localhost:8080",
  "http://homeassistant.local:40850",
  "http://core-deconz.local.hass.io:40850",
];

/** How long SSDP listens, and how long a probe waits for a gateway. */
const SSDP_DURATION = 3000;
const PROBE_TIMEOUT = 3000;
/** The unlock attempts: every 2 s for 60 s. */
const UNLOCK_INTERVAL = 2000;
const UNLOCK_DURATION = 60_000;

const UNLOCK_INSTRUCTION =
  "Unlock the gateway: in Phoscon, open Gateway › Advanced and click “Authenticate app”.";

const quiet = () => {};

function clientFor(runtime: CliRuntime, url: string, apiKey?: string) {
  return createGatewayClient({
    baseUrl: url,
    fetch: runtime.fetch,
    onResponseMismatch: quiet,
    ...(apiKey ? { apiKey } : {}),
  });
}

/** Reads the gateway without an API key: its bridge ID, name and versions. */
async function probe(runtime: CliRuntime, url: string) {
  const result = await findGateway({
    uris: [url],
    fetch: runtime.fetch,
    timeout: PROBE_TIMEOUT,
    onResponseMismatch: quiet,
  });
  return result.code === "unreachable" ? undefined : result.gateway;
}

/** Warns that the environment chooses the gateway, whatever `login` saves. */
function warnEnvTarget(runtime: CliRuntime) {
  const { env } = runtime;
  const set = ["DDF_GATEWAY_URL", "DDF_GATEWAY_API_KEY", "DDF_GATEWAY"].filter((name) => env[name]);
  if (set.length === 0) return;
  writeWarning(
    runtime,
    `${set.join(" and ")} ${set.length > 1 ? "are" : "is"} set: ${set.length > 1 ? "they take" : "it takes"} precedence over the default profile this login saves.`,
  );
}

interface Candidate {
  url: string;
  name: string;
  bridgeId: string;
  via: "ssdp" | "local" | "phoscon";
}

/**
 * SSDP for about 3 s, then the known local URLs (and Phoscon's answer with
 * `--phoscon`), each read without a key; then the human picks one.
 */
async function chooseGateway(runtime: CliRuntime, phoscon: boolean): Promise<string> {
  if (!canPrompt(runtime)) {
    throw usageError(
      "Give the gateway's URL with --url: searching for gateways needs a terminal to choose one.",
      "Run `ddf-tools auth login --url http://<address>:<port>`.",
      "url_required",
    );
  }
  writeNotice(runtime, "Searching for gateways…");
  const urls: Array<{ url: string; via: Candidate["via"] }> = [];
  try {
    for (const found of await runtime.discoverSsdp({ duration: SSDP_DURATION })) {
      urls.push({ url: found.url, via: "ssdp" });
    }
  } catch (error) {
    writeWarning(runtime, `SSDP search failed: ${(error as Error).message}`);
  }
  urls.push(...LOCAL_GATEWAY_URLS.map((url) => ({ url, via: "local" as const })));
  if (phoscon) {
    try {
      for (const found of await discoverPhoscon({ fetch: runtime.fetch })) {
        urls.push({ url: found.url, via: "phoscon" });
      }
    } catch (error) {
      writeWarning(runtime, `Phoscon discovery failed: ${(error as Error).message}`);
    }
  }

  const probed = await Promise.all(
    urls.map(async ({ url, via }) => {
      const gateway = await probe(runtime, url);
      return gateway && { url, via, name: gateway.basicConfig.name, bridgeId: gateway.bridgeId };
    }),
  );
  // One entry per gateway: SSDP first, then the local URLs, then Phoscon.
  const candidates: Candidate[] = [];
  for (const candidate of probed) {
    if (candidate && !candidates.some(({ bridgeId }) => bridgeId === candidate.bridgeId)) {
      candidates.push(candidate);
    }
  }
  if (candidates.length === 0) {
    throw new CliError({
      exitCode: ExitCode.notFound,
      kind: "usage",
      code: "no_gateway_found",
      message: "No gateway found on the local network.",
      hint: phoscon
        ? "Give the gateway's URL with --url."
        : "Give the gateway's URL with --url, or add --phoscon to ask the Phoscon discovery service.",
    });
  }
  candidates.forEach((candidate, index) => {
    writeNotice(
      runtime,
      `  ${index + 1}) ${candidate.name}  ${candidate.bridgeId}  ${candidate.url}  (${candidate.via})`,
    );
  });
  const answer = (await runtime.prompt(`Gateway [1-${candidates.length}, default 1]: `)).trim();
  const index = answer === "" ? 1 : Number(answer);
  const chosen = Number.isInteger(index) ? candidates[index - 1] : undefined;
  if (!chosen) {
    throw usageError(
      `"${answer}" is not one of the gateways listed.`,
      `Answer a number from 1 to ${candidates.length}, or give the URL with --url.`,
      "invalid_choice",
    );
  }
  return chosen.url;
}

function bridgeIdMismatch(profile: string, saved: string, found: string, url: string) {
  return usageError(
    `The profile "${profile}" belongs to the gateway ${saved}, but ${url} is the gateway ${found}.`,
    `If the gateway was replaced, remove the old profile with \`ddf-tools auth logout -g ${profile} --local-only\` and log in again; otherwise pick another profile name with --name.`,
    "bridge_id_mismatch",
  );
}

/**
 * The profile a login saves: the one of this bridge ID, else `--name`, else
 * the gateway's name as a slug. A name taken by another gateway is refused.
 */
function profileName(
  profiles: GatewayProfiles,
  gateway: { bridgeId: string; name: string; url: string },
  given: string | undefined,
): string {
  const existing = Object.entries(profiles.profiles).find(
    ([, profile]) => profile.bridge_id === gateway.bridgeId,
  )?.[0];
  const name = given?.trim() || existing || slugify(gateway.name);
  const taken = profiles.profiles[name];
  if (taken && taken.bridge_id !== gateway.bridgeId) {
    throw bridgeIdMismatch(name, taken.bridge_id, gateway.bridgeId, gateway.url);
  }
  if (existing && existing !== name) {
    throw usageError(
      `The gateway ${gateway.bridgeId} is already saved as the profile "${existing}".`,
      `Log in again without --name to update "${existing}", or remove it first with \`ddf-tools auth logout -g ${existing}\`.`,
      "gateway_already_saved",
    );
  }
  return name;
}

const isLocked = (error: unknown) =>
  error instanceof ApiError && error.kind === "deconz" && error.code === "link_button_not_pressed";

/** Asks for a key until the gateway is unlocked: every 2 s for 60 s. */
async function unlockAndCreateKey(
  runtime: CliRuntime,
  client: ReturnType<typeof clientFor>,
  devicetype: string,
) {
  let waited = 0;
  for (;;) {
    try {
      return await createApiKey(client, { devicetype });
    } catch (error) {
      if (!isLocked(error)) throw error;
    }
    if (waited === 0) {
      writeNotice(runtime, `${UNLOCK_INSTRUCTION} Waiting ${UNLOCK_DURATION / 1000} s…`);
    }
    if (waited >= UNLOCK_DURATION) {
      throw new CliError({
        exitCode: ExitCode.auth,
        kind: "auth",
        code: "gateway_locked",
        message: `The gateway was not unlocked within ${UNLOCK_DURATION / 1000} s.`,
        hint: `${UNLOCK_INSTRUCTION} Then run the login again, or pipe the Phoscon password into --password-stdin.`,
      });
    }
    await runtime.sleep(UNLOCK_INTERVAL);
    waited += UNLOCK_INTERVAL;
  }
}

/** `--api-key-stdin`, then the Phoscon password (`--password-stdin` or asked), then unlocking. */
async function obtainApiKey(
  call: AuthCall,
  gateway: { url: string; bridgeId: string },
): Promise<string> {
  const { runtime } = call.context;
  const apiKeyStdin = call.option<boolean>("apiKeyStdin");
  const passwordStdin = call.option<boolean>("passwordStdin");
  if (apiKeyStdin && passwordStdin) {
    throw usageError(
      "--api-key-stdin and --password-stdin both read stdin.",
      "Give only one of them.",
      "conflicting_options",
    );
  }
  if (apiKeyStdin) {
    const apiKey = await readStdinSecret(runtime, "--api-key-stdin");
    const checked = await findGateway({
      uris: [gateway.url],
      apiKey,
      bridgeId: gateway.bridgeId,
      fetch: runtime.fetch,
      onResponseMismatch: quiet,
    });
    if (checked.code === "ok") return apiKey;
    throw diagnosisError(checked, gateway.url, "The gateway refused the API key read from stdin.");
  }

  const client = clientFor(runtime, gateway.url);
  const devicetype = `ddf-tools#${runtime.hostname}`;
  let password: string | undefined;
  if (passwordStdin) password = await readStdinSecret(runtime, "--password-stdin");
  else if (canPrompt(runtime)) {
    password =
      (await runtime.prompt("Phoscon password (leave empty to unlock the gateway instead): ", {
        secret: true,
      })) || undefined;
  }
  if (password === undefined) return unlockAndCreateKey(runtime, client, devicetype);
  try {
    return await createApiKey(client, { devicetype, password });
  } catch (error) {
    if (error instanceof ApiError && error.kind === "deconz") {
      throw new CliError({
        exitCode: ExitCode.auth,
        kind: "auth",
        code: "invalid_password",
        message: `The gateway refused the Phoscon password: ${error.message}`,
        hint: `Check the password, or log in without it and ${UNLOCK_INSTRUCTION.toLowerCase().replace(/\.$/, "")} when asked.`,
      });
    }
    throw error;
  }
}

async function login(call: AuthCall) {
  const { context, format, option } = call;
  const { runtime, config } = context;
  const profiles = await readGatewayProfiles(config);
  warnEnvTarget(runtime);
  const urlFlag = option<string>("url");
  const websocketFlag = option<string>("websocketUrl");
  const websocketUrl = websocketFlag
    ? normalizeWebsocketUrl(websocketFlag, "--websocket-url")
    : undefined;
  const url = urlFlag
    ? normalizeGatewayUrl(urlFlag, "--url")
    : await chooseGateway(runtime, option<boolean>("phoscon") === true);

  const found = await probe(runtime, url);
  if (!found) {
    throw new CliError({
      exitCode: ExitCode.network,
      kind: "network",
      code: "gateway_unreachable",
      message: `No deCONZ gateway answers at ${url}.`,
      hint: GATEWAY_HINTS.network,
    });
  }
  const gateway = { url, bridgeId: found.bridgeId, name: found.basicConfig.name };
  const profile = profileName(profiles, gateway, option<string>("name"));
  const apiKey = await obtainApiKey(call, gateway);

  await updateGatewayProfiles(config, (saved) => ({
    ...saved,
    default: profile,
    profiles: {
      ...saved.profiles,
      [profile]: {
        ...saved.profiles[profile],
        bridge_id: gateway.bridgeId,
        url,
        api_key: apiKey,
        ...(websocketUrl ? { websocket_url: websocketUrl } : {}),
      },
    },
  }));
  const result = {
    profile,
    bridge_id: gateway.bridgeId,
    url,
    name: gateway.name,
    api_key_prefix: apiKeyPrefix(apiKey),
  };
  if (format === "json") writeResult(runtime, format, result);
  else {
    writeNotice(
      runtime,
      `Logged in to ${gateway.name} (${gateway.bridgeId}) at ${url}. Profile "${profile}" saved in ${config.path}, as the default gateway.`,
    );
  }
}

/** Every known gateway: the one the environment defines first, then the profiles. */
function knownGateways(runtime: CliRuntime, profiles: GatewayProfiles) {
  const current = resolveGatewayTarget({ env: runtime.env, profiles });
  const targets: Array<GatewayTarget & { default: boolean }> = [];
  if (current?.source === "env") targets.push({ ...current, default: true });
  for (const [name, profile] of Object.entries(profiles.profiles)) {
    targets.push({
      profile: name,
      url: profile.url,
      apiKey: profile.api_key,
      bridgeId: profile.bridge_id,
      selectedBy: "default",
      source: "file",
      default: current?.source === "file" && current.profile === name,
    });
  }
  return targets;
}

/** A gateway as `list` and `status` show it: never the API key itself. */
function shown(target: GatewayTarget & { default: boolean }) {
  return {
    profile: target.profile,
    bridge_id: target.bridgeId,
    url: target.url,
    api_key_prefix: apiKeyPrefix(target.apiKey),
    url_source: target.source,
    api_key_source: target.source,
    default: target.default,
  };
}

const NO_PROFILE = `No gateway profile: ${GATEWAY_LOGIN_ADVICE}.`;

async function list({ context, format }: AuthCall) {
  const { runtime } = context;
  const rows = knownGateways(runtime, await readGatewayProfiles(context.config)).map(shown);
  if (format === "json") writeResult(runtime, format, { gateway: rows });
  else if (rows.length === 0) writeNotice(runtime, NO_PROFILE);
  else {
    writeResult(runtime, format, rows, {
      columns: ["profile", "bridge_id", "url", "api_key_prefix", "url_source", "default"],
    });
  }
}

/** The failure a diagnosis other than `ok` stands for. */
function diagnosisError(result: FindGatewayResult, url: string, refused: string): CliError {
  switch (result.code) {
    case "invalid_api_key":
      return new CliError({
        exitCode: ExitCode.auth,
        kind: "auth",
        code: "invalid_api_key",
        message: refused,
        hint: `To get a new key, ${GATEWAY_LOGIN_ADVICE}.`,
      });
    case "bridge_id_mismatch":
      return new CliError({
        exitCode: ExitCode.notFound,
        kind: "usage",
        code: "bridge_id_mismatch",
        message: `${url} is the gateway ${result.gateway.bridgeId}, not ${result.expected}.`,
        hint: "If the gateway moved, log in again with its new address: `ddf-tools auth login --url <url>`.",
      });
    case "config_failed":
      return new CliError({
        exitCode: result.error.kind === "network" ? ExitCode.network : ExitCode.failure,
        kind: result.error.kind,
        code: "config_failed",
        message: `The gateway at ${url} answers, but reading its configuration with the API key failed: ${result.error.message}`,
        hint: GATEWAY_HINTS.network!,
      });
    default:
      return new CliError({
        exitCode: ExitCode.network,
        kind: "network",
        code: "gateway_unreachable",
        message: `No deCONZ gateway answers at ${url}.`,
        hint: GATEWAY_HINTS.network!,
      });
  }
}

/**
 * Diagnoses every known gateway with `findGateway`. Fails only on the default
 * one: invalid key (3), another gateway at its address (4), unreachable (5).
 */
async function status({ context, format }: AuthCall) {
  const { runtime } = context;
  const targets = knownGateways(runtime, await readGatewayProfiles(context.config));
  const checks = await Promise.all(
    targets.map(async (target) => {
      const result = await findGateway({
        uris: [target.url],
        apiKey: target.apiKey,
        ...(target.bridgeId ? { bridgeId: target.bridgeId } : {}),
        fetch: runtime.fetch,
        onResponseMismatch: quiet,
      });
      const failure =
        result.code === "ok"
          ? null
          : diagnosisError(
              result,
              target.url,
              `The gateway at ${target.url} refuses the saved API key.`,
            );
      const basic = result.code === "unreachable" ? undefined : result.gateway.basicConfig;
      return {
        target,
        failure,
        line: {
          ...shown(target),
          status: result.code,
          gateway: basic
            ? {
                name: basic.name,
                bridge_id: basic.bridgeid,
                swversion: basic.swversion,
                apiversion: basic.apiversion,
                datastoreversion: basic.datastoreversion,
                fwversion: result.code === "ok" ? (result.gateway.config.fwversion ?? null) : null,
              }
            : null,
          error: failure && { code: failure.code, message: failure.message },
        },
      };
    }),
  );

  if (format === "json") writeResult(runtime, format, { gateway: checks.map(({ line }) => line) });
  else if (checks.length === 0) writeNotice(runtime, NO_PROFILE);
  else {
    for (const { line } of checks) {
      const label = line.profile ?? "DDF_GATEWAY_URL";
      const mark = line.default ? " (default)" : "";
      const versions = line.gateway
        ? `${line.gateway.name}, deCONZ ${line.gateway.swversion}, API ${line.gateway.apiversion}${line.gateway.fwversion ? `, firmware ${line.gateway.fwversion}` : ""}`
        : "";
      const state = line.status === "ok" ? versions : `${line.status}: ${line.error!.message}`;
      runtime.stdout.write(
        `${line.status === "ok" ? "✓" : "✗"} ${label}${mark} ${line.url}: ${state} (key ${line.api_key_prefix}…, from ${line.url_source === "env" ? "the environment" : "config.json"})\n`,
      );
    }
  }

  const failed = checks.find(({ target }) => target.default)?.failure;
  if (failed) {
    throw new CliError({
      exitCode: failed.exitCode,
      kind: failed.kind,
      code: failed.code ?? undefined,
      message: `The default gateway is invalid: ${failed.message}`,
      hint: failed.hint ?? undefined,
    });
  }
}

/** Refuses to act on a gateway the environment chose. */
function assertNotFromEnv(target: GatewayTarget, action: string) {
  if (target.selectedBy !== "env" && target.selectedBy !== "DDF_GATEWAY") return;
  const variables =
    target.selectedBy === "env" ? "DDF_GATEWAY_URL and DDF_GATEWAY_API_KEY" : "DDF_GATEWAY";
  throw usageError(
    `${variables} ${target.selectedBy === "env" ? "set" : "sets"} the gateway: ${action} does not apply to it.`,
    `Name the profile with -g <profile>, or unset ${variables}.`,
    "credentials_from_env",
  );
}

async function switchProfile({ context, format, option }: AuthCall) {
  const { runtime, config } = context;
  const profiles = await readGatewayProfiles(config);
  const name = option<string>("gateway");
  if (!name) {
    const current = resolveGatewayTarget({ env: runtime.env, profiles });
    if (current) assertNotFromEnv(current, "auth switch");
    throw usageError(
      "Give the profile to use by default with -g <profile>.",
      `Saved gateway profiles: ${Object.keys(profiles.profiles).join(", ") || "none"}.`,
      "profile_required",
    );
  }
  resolveGatewayTarget({ profile: name, env: {}, profiles });
  await updateGatewayProfiles(config, (saved) => ({ ...saved, default: name }));
  if (runtime.env.DDF_GATEWAY || runtime.env.DDF_GATEWAY_URL) {
    writeWarning(
      runtime,
      "the environment (DDF_GATEWAY, DDF_GATEWAY_URL) still chooses the gateway over the default profile.",
    );
  }
  if (format === "json") writeResult(runtime, format, { profile: name });
  else writeNotice(runtime, `Default gateway profile: ${name}.`);
}

/** Why a key cannot be revoked, by diagnosis. */
const revokeObstacle = {
  unreachable: "gateway unreachable",
  bridge_id_mismatch: "another gateway answers at that address",
  config_failed: "the gateway's configuration could not be read",
} as const;

/** Revokes the profile's key on its gateway; `false`, with a warning, when that fails. */
async function revoke(runtime: CliRuntime, target: GatewayTarget): Promise<boolean> {
  const manual = "Revoke the key in Phoscon (Gateway › Advanced › Authenticated apps) if needed.";
  const result = await findGateway({
    uris: [target.url],
    apiKey: target.apiKey,
    ...(target.bridgeId ? { bridgeId: target.bridgeId } : {}),
    fetch: runtime.fetch,
    onResponseMismatch: quiet,
  });
  if (result.code === "invalid_api_key") {
    writeWarning(runtime, "the gateway already refuses this key: nothing to revoke.");
    return false;
  }
  if (result.code !== "ok") {
    writeWarning(
      runtime,
      `the key could not be revoked (${revokeObstacle[result.code]}); the profile is removed locally only. ${manual}`,
    );
    return false;
  }
  try {
    await result.gateway.client.request(configEndpoints.deleteApiKey, { key: target.apiKey });
    return true;
  } catch (error) {
    writeWarning(
      runtime,
      `the key could not be revoked (${(error as Error).message}); the profile is removed locally only. ${manual}`,
    );
    return false;
  }
}

async function logout({ context, format, option }: AuthCall) {
  const { runtime, config } = context;
  const profiles = await readGatewayProfiles(config);
  const target = resolveGatewayTarget({
    profile: option<string>("gateway"),
    env: runtime.env,
    profiles,
  });
  if (!target) {
    throw new CliError({
      exitCode: ExitCode.notFound,
      kind: "usage",
      code: "profile_not_found",
      message: "No gateway profile to log out of.",
      hint: "Name one with -g <profile>; `ddf-tools auth list` lists them.",
    });
  }
  assertNotFromEnv(target, "auth logout");
  const name = target.profile!;
  const revoked = option<boolean>("localOnly") ? false : await revoke(runtime, target);

  let defaultRemoved = false;
  const remaining = await updateGatewayProfiles(
    config,
    ({ default: current, profiles: all, ...rest }) => {
      const { [name]: _, ...others } = all;
      defaultRemoved = current === name;
      return { ...rest, ...(defaultRemoved ? {} : { default: current }), profiles: others };
    },
  );
  const result = { profile: name, bridge_id: target.bridgeId, url: target.url, revoked };
  if (format === "json") writeResult(runtime, format, result);
  else {
    writeNotice(
      runtime,
      `Logged out of "${name}" (${target.url}).${revoked ? " The API key is revoked on the gateway." : ""}`,
    );
  }
  if (defaultRemoved && Object.keys(remaining.profiles).length > 0) {
    writeNotice(
      runtime,
      "No default gateway profile any more: choose one with `ddf-tools auth switch -g <profile>`.",
    );
  }
}

/** `auth token` for a gateway: prints the profile's API key. */
async function printApiKey({ context, format, option }: AuthCall) {
  const { runtime } = context;
  const target = resolveGatewayTarget({
    profile: option<string>("gateway"),
    env: runtime.env,
    profiles: await readGatewayProfiles(context.config),
  });
  if (!target) {
    throw new CliError({
      exitCode: ExitCode.auth,
      kind: "auth",
      code: "no_gateway",
      message: "No gateway API key.",
      hint: `To get one, ${GATEWAY_LOGIN_ADVICE}.`,
    });
  }
  if (format === "json") {
    writeResult(runtime, format, {
      profile: target.profile,
      url: target.url,
      source: target.source,
      api_key: target.apiKey,
    });
  } else runtime.stdout.write(`${target.apiKey}\n`);
}

/** `auth …` without a flag: gateway profiles, one per bridge ID, with a default one. */
export const gatewayAuthTarget: AuthTarget = {
  description: "gateway profiles by default",
  options: {
    login: () => [
      new Option(
        "--url <url>",
        "The gateway's URL; searched for on a terminal when absent (with --store: the store's URL)",
      ),
      new Option("--name <profile>", "The profile's name (default: the gateway's name as a slug)"),
      new Option("--api-key-stdin", "Read an existing gateway API key from stdin"),
      new Option(
        "--password-stdin",
        "Read the Phoscon password from stdin, instead of asking for it or unlocking the gateway",
      ),
      new Option("--phoscon", "Also ask the Phoscon discovery service when searching"),
      new Option(
        "--websocket-url <url>",
        "Save the gateway's websocket URL in the profile, when it cannot be deduced (a proxy…)",
      ),
    ],
    switch: () => [gatewayOption()],
    logout: () => [
      gatewayOption(),
      new Option("--local-only", "Remove the profile without revoking its key on the gateway"),
    ],
    token: () => [gatewayOption()],
  },
  verbs: { login, list, status, switch: switchProfile, logout, token: printApiKey },
  hints: GATEWAY_HINTS,
};
