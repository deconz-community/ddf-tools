/// <reference types="node" />
import { createSocket } from "node:dgram";
import { ApiError } from "../../core/error.js";

const SSDP_ADDRESS = "239.255.255.250";
const SSDP_PORT = 1900;

/** The part of a Node `dgram` socket the search uses, so tests can inject their own. */
export interface SsdpSocket {
  on(
    event: "message",
    listener: (message: Uint8Array, remote: { address: string }) => void,
  ): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  bind(callback?: () => void): unknown;
  send(
    message: Uint8Array | string,
    port: number,
    address: string,
    callback?: (error: Error | null) => void,
  ): void;
  close(): void;
}

export interface DiscoverSsdpOptions {
  /** How long to listen for answers, in milliseconds. Defaults to 3000. */
  duration?: number;
  /** Stops listening early; the gateways found so far are returned. */
  signal?: AbortSignal;
  /** Creates the UDP socket. Defaults to an IPv4 `dgram` socket. */
  createSocket?: () => SsdpSocket;
}

export interface SsdpGateway {
  /** `GWID.phoscon.de`, upper case. */
  bridgeId: string;
  /** The gateway's REST API: the origin of `location`. */
  url: string;
  /** `LOCATION`: the gateway's `description.xml`. */
  location: string;
}

/** The headers of an SSDP answer, names in lower case. */
function headersOf(text: string): Map<string, string> | undefined {
  const [status, ...lines] = text.split(/\r?\n/);
  if (!status?.startsWith("HTTP/1.1 200")) return undefined;
  const headers = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon > 0)
      headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return headers;
}

function gatewayOf(text: string): SsdpGateway | undefined {
  const headers = headersOf(text);
  const bridgeId = headers?.get("gwid.phoscon.de");
  const location = headers?.get("location");
  if (!bridgeId || !location) return undefined;
  try {
    return { bridgeId: bridgeId.toUpperCase(), url: new URL(location).origin, location };
  } catch {
    return undefined;
  }
}

/**
 * Looks for deCONZ gateways on the local network by SSDP: sends one
 * `M-SEARCH` to `239.255.255.250:1900`, then collects the answers that carry
 * `GWID.phoscon.de` for `duration` milliseconds, one per bridge ID.
 */
export function discoverSsdp(options: DiscoverSsdpOptions = {}): Promise<SsdpGateway[]> {
  const duration = options.duration ?? 3000;
  const socket: SsdpSocket = options.createSocket
    ? options.createSocket()
    : (createSocket({ type: "udp4", reuseAddr: true }) as unknown as SsdpSocket);
  const found = new Map<string, SsdpGateway>();
  const search = [
    "M-SEARCH * HTTP/1.1",
    `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}`,
    'MAN: "ssdp:discover"',
    `MX: ${Math.max(1, Math.min(5, Math.floor(duration / 1000)))}`,
    "ST: urn:schemas-upnp-org:device:basic:1",
    "",
    "",
  ].join("\r\n");

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      try {
        socket.close();
      } catch {
        // Already closed.
      }
      if (error) {
        reject(
          new ApiError({
            kind: "network",
            code: "ssdp_failed",
            message: `SSDP discovery failed: ${error.message}`,
            cause: error,
          }),
        );
      } else {
        resolve([...found.values()]);
      }
    };
    const onAbort = () => finish();

    socket.on("error", (error) => finish(error));
    socket.on("message", (message) => {
      const gateway = gatewayOf(new TextDecoder().decode(message));
      if (gateway && !found.has(gateway.bridgeId)) found.set(gateway.bridgeId, gateway);
    });
    if (options.signal?.aborted) return finish();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    socket.bind(() => {
      if (settled) return;
      socket.send(search, SSDP_PORT, SSDP_ADDRESS, (error) => {
        if (error) finish(error);
      });
      timer = setTimeout(() => finish(), duration);
    });
  });
}
