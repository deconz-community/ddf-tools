/**
 * Deterministic anonymization of a recorded gateway fixture.
 *
 * Each real value maps to a placeholder numbered by order of first appearance,
 * so the same input always gives the same output, the same real value gives the
 * same placeholder everywhere (values, object keys, resource paths, events), and
 * a placeholder cannot be reversed by hashing candidate values.
 */
import type { GatewayFixture } from "../../test/support/gateway/fixture.ts";

export interface FixtureSecrets {
  /** The API keys the recording used; the whitelist keys are added automatically. */
  apiKeys: string[];
  /** Host names or IPs the recording reached, such as the `--url` host. */
  hosts: string[];
}

const HEX = "[0-9a-f]";
// 64-bit IEEE addresses (uniqueid, devices) and 48-bit MACs, not part of a longer run.
const IEEE = new RegExp(`(?<![0-9a-f:])${HEX}{2}(?::${HEX}{2}){7}(?![0-9a-f:])`, "gi");
const MAC = new RegExp(`(?<![0-9a-f:])${HEX}{2}(?::${HEX}{2}){5}(?![0-9a-f:])`, "gi");
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
// Keys whose IPv4 values are addresses; `netmask` and version strings are left alone.
const IP_KEY = /ip|gateway|address|host/i;
const NOT_PERSONAL_IPS = new Set(["0.0.0.0", "127.0.0.1", "255.255.255.255"]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Counter-based placeholders, one map per kind of value. */
class Placeholders {
  private readonly maps = new Map<string, Map<string, string>>();

  get(kind: string, real: string, make: (index: number) => string): string {
    let map = this.maps.get(kind);
    if (!map) this.maps.set(kind, (map = new Map()));
    let placeholder = map.get(real);
    if (placeholder === undefined) {
      placeholder = make(map.size + 1);
      map.set(real, placeholder);
    }
    return placeholder;
  }
}

/** `n` as `bytes` colon-separated hex bytes. */
function counterBytes(n: number, bytes: number) {
  const hex = n.toString(16).padStart(bytes * 2, "0");
  return hex.match(/../g)!.join(":");
}

const placeholderIp = (n: number) =>
  n <= 254 ? `192.0.2.${n}` : n <= 508 ? `198.51.100.${n - 254}` : `203.0.113.${n - 508}`;

function keepCase(original: string, replacement: string) {
  return original === original.toLowerCase()
    ? replacement.toLowerCase()
    : replacement.toUpperCase();
}

/** Returns an anonymized copy of `fixture`; the input is not modified. */
export function anonymizeFixture(fixture: GatewayFixture, secrets: FixtureSecrets): GatewayFixture {
  const placeholders = new Placeholders();

  // First pass: the values that are only recognizable from where they appear.
  const apiKeys = new Set(secrets.apiKeys.filter(Boolean));
  const userNames = new Map<string, string>();
  const bridgeIds = new Set<string>();
  const uuids = new Set<string>();
  const ips = new Set(secrets.hosts.filter((host) => IPV4.test(host)));

  const config = fixture.resources["/config"];
  if (isObject(config) && isObject(config.whitelist)) {
    for (const [key, entry] of Object.entries(config.whitelist)) {
      apiKeys.add(key);
      if (isObject(entry) && typeof entry.name === "string" && !userNames.has(entry.name)) {
        userNames.set(entry.name, `user-${userNames.size + 1}`);
      }
    }
  }
  for (const source of [fixture.basicConfig, config]) {
    if (isObject(source) && typeof source.bridgeid === "string" && source.bridgeid) {
      bridgeIds.add(source.bridgeid.toLowerCase());
    }
    // The gateway's UPnP UUID identifies it as surely as its bridge ID.
    if (isObject(source) && typeof source.uuid === "string" && source.uuid) {
      uuids.add(source.uuid.toLowerCase());
    }
  }
  (function collectIps(value: unknown, key: string) {
    if (typeof value === "string") {
      if (IP_KEY.test(key) && IPV4.test(value) && !NOT_PERSONAL_IPS.has(value)) ips.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) collectIps(item, key);
    } else if (isObject(value)) {
      for (const [childKey, child] of Object.entries(value)) collectIps(child, childKey);
    }
  })(
    {
      basicConfig: fixture.basicConfig,
      resources: fixture.resources,
      events: fixture.events.map((event) => event.message),
    },
    "",
  );

  const ieee = (real: string) =>
    placeholders.get(
      "ieee",
      real.toLowerCase(),
      // Nothing of the real address is kept, not even the manufacturer prefix.
      (n) => counterBytes(n, 8),
    );
  const mac = (real: string) =>
    placeholders.get(
      "mac",
      real.toLowerCase(),
      // A locally administered address: `02` cannot be a manufacturer prefix.
      (n) => `02:00:00:${counterBytes(n, 3)}`,
    );
  // The bridge ID is the coordinator's IEEE address without separators.
  const bridgeId = (real: string) => {
    const colons = real.toLowerCase().match(/../g)!.join(":");
    return ieee(colons).replaceAll(":", "").toUpperCase();
  };
  const apiKey = (real: string) =>
    placeholders.get("apikey", real, (n) =>
      n.toString(16).toUpperCase().padStart(real.length, "0"),
    );
  const ip = (real: string) => placeholders.get("ip", real, placeholderIp);
  const uuid = (real: string) =>
    placeholders.get(
      "uuid",
      real.toLowerCase(),
      (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`,
    );

  const sortedByLength = (values: Iterable<string>) =>
    [...values].sort((a, b) => b.length - a.length);
  const keyPattern = apiKeys.size
    ? new RegExp(sortedByLength(apiKeys).map(escapeRegExp).join("|"), "g")
    : undefined;
  const bridgePattern = bridgeIds.size
    ? new RegExp(sortedByLength(bridgeIds).map(escapeRegExp).join("|"), "gi")
    : undefined;
  const uuidPattern = uuids.size
    ? new RegExp([...uuids].map(escapeRegExp).join("|"), "gi")
    : undefined;
  const ipPattern = ips.size
    ? new RegExp(`(?<![\\d.])(?:${sortedByLength(ips).map(escapeRegExp).join("|")})(?![\\d.])`, "g")
    : undefined;

  function text(value: string): string {
    let result = value;
    if (keyPattern) result = result.replace(keyPattern, apiKey);
    if (bridgePattern)
      result = result.replace(bridgePattern, (real) => keepCase(real, bridgeId(real)));
    if (uuidPattern) result = result.replace(uuidPattern, (real) => keepCase(real, uuid(real)));
    result = result.replace(IEEE, ieee).replace(MAC, mac);
    if (ipPattern) result = result.replace(ipPattern, ip);
    return result;
  }

  // Fields replaced by where they are rather than by what they look like.
  function personal(path: string[], value: string): string | undefined {
    const key = path.at(-1);
    if ((key === "lat" || key === "long") && /^-?\d/.test(value)) {
      return `0.0000${/[NSEW]$/i.test(value) ? value.slice(-1) : ""}`;
    }
    if ((key === "wifiname" || key === "wificlientname") && value) {
      return placeholders.get("wifi", value, (n) => `wifi-${n}`);
    }
    if (key === "homebridgepin") return value.replace(/\d/g, "0");
    if (key === "name" && path.at(-3) === "whitelist") return userNames.get(value) ?? value;
    // The gateway's name, chosen by its owner: Phoscon's default instead.
    if (key === "name" && path.length === 2 && path[0] === "/config") return "Phoscon-GW";
    return undefined;
  }

  // The Zigbee network's PAN ID identifies it: numbered like the other placeholders.
  const panId = (real: number) => Number(placeholders.get("panid", String(real), String));

  function walk(value: unknown, path: string[] = []): unknown {
    if (typeof value === "string") return personal(path, value) ?? text(value);
    if (typeof value === "number" && path.at(-1) === "panid") return panId(value);
    if (Array.isArray(value)) return value.map((item) => walk(item, path));
    if (!isObject(value)) return value;
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value))
      result[text(key)] = walk(child, [...path, key]);
    return result;
  }

  return {
    // Failed reads are listed by path, such as `/devices/<uniqueid>`.
    meta: {
      ...structuredClone(fixture.meta),
      unavailable: walk(fixture.meta.unavailable) as Record<string, number>,
    },
    // Walked as the `/config` it is a part of.
    basicConfig: walk(fixture.basicConfig, ["/config"]) as Record<string, unknown>,
    resources: walk(fixture.resources) as Record<string, unknown>,
    events: fixture.events.map((event) => ({ at: event.at, message: walk(event.message) })),
  };
}
