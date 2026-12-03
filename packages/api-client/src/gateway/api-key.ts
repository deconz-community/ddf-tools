import type { GatewayClient } from "./client.js";
import * as config from "./endpoints/config.js";

/** The admin user of every gateway (`gwAdminUserName`). */
const ADMIN_USER = "delight";

export interface CreateApiKeyOptions {
  /** The name the gateway shows for the key, such as `ddf-tools#<hostname>`. */
  devicetype: string;
  /** The admin password, sent as `Authorization: Basic delight:<password>`. */
  password?: string;
  /** The gateway's install code, used to answer its challenge (`GET /api/challenge`). */
  installCode?: string;
  signal?: AbortSignal;
}

const toBase64 = (text: string) =>
  btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(""));

async function hmacSha256Hex(key: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * Asks the gateway for a new API key and returns it; the client's options are
 * not changed. Without `password` or `installCode`, the gateway must be
 * unlocked first (Phoscon › Gateway › Authenticate app): until then it throws an
 * `ApiError` coded `link_button_not_pressed`, and the caller decides whether to
 * try again.
 */
export async function createApiKey(
  client: GatewayClient,
  options: CreateApiKeyOptions,
): Promise<string> {
  const { devicetype, password, installCode, signal } = options;
  const params: { devicetype: string; "hmac-sha256"?: string } = { devicetype };
  if (installCode !== undefined) {
    const { challenge } = await client.request(config.getChallenge, {}, { signal });
    params["hmac-sha256"] = await hmacSha256Hex(installCode.toLowerCase(), challenge);
  }
  const headers =
    password === undefined
      ? undefined
      : { Authorization: `Basic ${toBase64(`${ADMIN_USER}:${password}`)}` };
  const { username } = await client.request(config.createApiKey, params, { signal, headers });
  return username;
}
