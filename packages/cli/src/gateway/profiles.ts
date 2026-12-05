import { z } from "zod";
import type { ConfigFile } from "../core/config";
import { CliError, ExitCode, usageError } from "../core/errors";

const profileSchema = z.looseObject({
  /** The gateway's bridge ID, which identifies it: one profile per bridge ID. */
  bridge_id: z.string().min(1),
  /** The gateway's REST API, without `/api`. */
  url: z.string().min(1),
  api_key: z.string().min(1),
  /** The gateway's websocket, when it cannot be deduced (a proxy…). */
  websocket_url: z.string().min(1).optional(),
});

/** The `gateway` section of `config.json`: one profile per gateway, and a default one. */
const sectionSchema = z.looseObject({
  default: z.string().optional(),
  profiles: z.record(z.string(), profileSchema).default({}),
});

export type GatewayProfile = z.infer<typeof profileSchema>;
export type GatewayProfiles = z.infer<typeof sectionSchema>;

/** What an API key is recognised by, without revealing it. */
export function apiKeyPrefix(apiKey: string): string {
  return apiKey.slice(0, 4);
}

/** `Phoscon GW (salon)` → `phoscon-gw-salon`. */
export function slugify(name: string): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "gateway"
  );
}

/** A gateway URL as profiles keep it: origin and path, without a trailing slash. */
export function normalizeGatewayUrl(url: string, source = "the gateway URL"): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw usageError(
      `Invalid gateway URL "${url}" in ${source}.`,
      "Give a full URL such as http://192.168.1.10:80.",
      "invalid_url",
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw usageError(
      `Invalid gateway URL "${url}" in ${source}.`,
      "Give an http:// or https:// URL such as http://192.168.1.10:80.",
      "invalid_url",
    );
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

/** A websocket URL: `ws://` or `wss://`. */
export function normalizeWebsocketUrl(url: string, source: string): string {
  let parsed: URL | undefined;
  try {
    parsed = new URL(url);
  } catch {
    parsed = undefined;
  }
  if (!parsed || (parsed.protocol !== "ws:" && parsed.protocol !== "wss:")) {
    throw usageError(
      `Invalid websocket URL "${url}" in ${source}.`,
      "Give a ws:// or wss:// URL such as ws://192.168.1.10:443.",
      "invalid_url",
    );
  }
  return url;
}

function parse(data: unknown, file: string): GatewayProfiles {
  const parsed = sectionSchema.safeParse(data ?? {});
  if (parsed.success) return parsed.data;
  throw new CliError({
    exitCode: ExitCode.failure,
    kind: "config",
    code: "invalid_config",
    message: `Invalid gateway profiles in ${file}.`,
    hint: `Fix the "gateway" section of ${file}, or delete it and log in again.`,
  });
}

/** The saved gateway profiles; none without a config file. */
export async function readGatewayProfiles(
  config: ConfigFile | undefined,
): Promise<GatewayProfiles> {
  if (!config) return { profiles: {} };
  return parse((await config.read()).gateway, config.path);
}

/** Changes the saved gateway profiles and writes them back. */
export async function updateGatewayProfiles(
  config: ConfigFile,
  change: (profiles: GatewayProfiles) => GatewayProfiles,
): Promise<GatewayProfiles> {
  let next: GatewayProfiles | undefined;
  await config.update((saved) => {
    next = change(parse(saved.gateway, config.path));
    return { ...saved, gateway: next };
  });
  return next!;
}
