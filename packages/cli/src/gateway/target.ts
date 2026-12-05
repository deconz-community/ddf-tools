import { Option } from "commander";
import { CliError, ExitCode, usageError, type ErrorHints } from "../core/errors";
import type { CliRuntime } from "../core/runtime";
import { normalizeGatewayUrl, type GatewayProfile, type GatewayProfiles } from "./profiles";

/** How to get a gateway API key, for hints and messages. */
export const GATEWAY_LOGIN_ADVICE =
  "log in with `ddf-tools auth login`, or set DDF_GATEWAY_URL and DDF_GATEWAY_API_KEY";

export const GATEWAY_HINTS: ErrorHints = {
  auth: `The gateway refused the API key: ${GATEWAY_LOGIN_ADVICE}.`,
  network: "Check the gateway's URL and that deCONZ is running, then retry.",
};

/** `-g, --gateway <profile>`, at the root and on the `auth` verbs. */
export function gatewayOption() {
  return new Option(
    "-g, --gateway <profile>",
    "The gateway profile (default: DDF_GATEWAY_URL + DDF_GATEWAY_API_KEY, then DDF_GATEWAY, then the default profile)",
  );
}

/**
 * What chose the gateway: `-g, --gateway`, `DDF_GATEWAY`, the
 * `DDF_GATEWAY_URL` + `DDF_GATEWAY_API_KEY` pair, or the default profile.
 */
export type GatewaySelection = "flag" | "DDF_GATEWAY" | "env" | "default";

/** The gateway a command talks to. */
export interface GatewayTarget {
  /** The profile's name; `null` for the gateway the environment defines. */
  profile: string | null;
  url: string;
  apiKey: string;
  /** The bridge ID the gateway must have; `null` when the environment defines it. */
  bridgeId: string | null;
  selectedBy: GatewaySelection;
  /** Where the URL and the API key come from: the environment or `config.json`. */
  source: "env" | "file";
  /** The profile's websocket URL, when it saves one. */
  websocketUrl?: string;
}

function profileNotFound(name: string, origin: string, profiles: GatewayProfiles) {
  const saved = Object.keys(profiles.profiles);
  return new CliError({
    exitCode: ExitCode.notFound,
    kind: "usage",
    code: "profile_not_found",
    message: `No gateway profile is named "${name}" (${origin}).`,
    hint:
      saved.length > 0
        ? `Saved gateway profiles: ${saved.join(", ")}.`
        : `To add one, ${GATEWAY_LOGIN_ADVICE}.`,
  });
}

function fromProfile(
  name: string,
  profile: GatewayProfile,
  selectedBy: GatewaySelection,
): GatewayTarget {
  return {
    profile: name,
    url: profile.url,
    apiKey: profile.api_key,
    bridgeId: profile.bridge_id,
    selectedBy,
    source: "file",
    ...(profile.websocket_url ? { websocketUrl: profile.websocket_url } : {}),
  };
}

/** The `DDF_GATEWAY_URL` + `DDF_GATEWAY_API_KEY` gateway; one without the other is a usage error. */
export function gatewayFromEnv(env: CliRuntime["env"]): GatewayTarget | undefined {
  const url = env.DDF_GATEWAY_URL;
  const apiKey = env.DDF_GATEWAY_API_KEY;
  if (!url && !apiKey) return undefined;
  if (!url || !apiKey) {
    throw usageError(
      `${url ? "DDF_GATEWAY_URL" : "DDF_GATEWAY_API_KEY"} is set without ${url ? "DDF_GATEWAY_API_KEY" : "DDF_GATEWAY_URL"}.`,
      "Set both DDF_GATEWAY_URL and DDF_GATEWAY_API_KEY, or neither.",
      "incomplete_gateway_env",
    );
  }
  return {
    profile: null,
    url: normalizeGatewayUrl(url, "DDF_GATEWAY_URL"),
    apiKey,
    bridgeId: null,
    selectedBy: "env",
    source: "env",
  };
}

/**
 * The gateway to talk to: `-g, --gateway <profile>` > the environment
 * (`DDF_GATEWAY_URL` + `DDF_GATEWAY_API_KEY`, then `DDF_GATEWAY`) > the default
 * profile. `undefined` when none applies. A profile named by the flag or
 * `DDF_GATEWAY` must exist.
 */
export function resolveGatewayTarget(input: {
  profile?: string;
  env: CliRuntime["env"];
  profiles: GatewayProfiles;
}): GatewayTarget | undefined {
  const { env, profiles } = input;
  // An incomplete pair is reported whatever wins.
  const fromEnv = gatewayFromEnv(env);
  const named = (name: string, selectedBy: GatewaySelection, origin: string) => {
    const profile = profiles.profiles[name];
    if (!profile) throw profileNotFound(name, origin, profiles);
    return fromProfile(name, profile, selectedBy);
  };
  if (input.profile) return named(input.profile, "flag", "--gateway");
  if (fromEnv) return fromEnv;
  if (env.DDF_GATEWAY) return named(env.DDF_GATEWAY, "DDF_GATEWAY", "DDF_GATEWAY");
  const fallback = profiles.default;
  if (fallback && profiles.profiles[fallback]) {
    return fromProfile(fallback, profiles.profiles[fallback], "default");
  }
  return undefined;
}

/** {@link resolveGatewayTarget}, failing with code 3 and the login hint when no gateway applies. */
export function requireGatewayTarget(input: Parameters<typeof resolveGatewayTarget>[0]) {
  const target = resolveGatewayTarget(input);
  if (target) return target;
  throw new CliError({
    exitCode: ExitCode.auth,
    kind: "auth",
    code: "no_gateway",
    message: "No gateway to talk to.",
    hint: `To add one, ${GATEWAY_LOGIN_ADVICE}.`,
  });
}
