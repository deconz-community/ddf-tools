import { createHash, createECDH, randomUUID } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import process from "node:process";
import { createTestStore } from "../../../apps/store/test/support.js";
import * as schema from "../../../apps/store/src/db/schema.js";
import { createSignature, decode, encode } from "../../bundler/index.js";

/** A system signing key, as the store derives it from a hex private key. */
function systemKey(fill: number) {
  const ecdh = createECDH("secp256k1");
  const privateKey = Buffer.alloc(32, fill);
  ecdh.setPrivateKey(privateKey);
  return {
    privateKey: privateKey.toString("hex"),
    publicKey: ecdh.getPublicKey("hex", "compressed"),
  };
}

export const storeUrl = "http://store.test";

/** An in-memory store with one author who owns a store token and a signing key. */
export function createStoreWithAuthor() {
  const store = createTestStore({
    systemSigningKeys: { beta: systemKey(11), stable: systemKey(12), deprecated: systemKey(13) },
  });
  const privateKey = Buffer.alloc(32, 7);
  const ecdh = createECDH("secp256k1");
  ecdh.setPrivateKey(privateKey);
  const secret = "cli-store-token";
  store.database
    .insert(schema.users)
    .values({
      id: "cli-author",
      email: "cli@example.com",
      passwordHash: "unused",
      username: "cli-author",
      publicKey: ecdh.getPublicKey("hex", "compressed"),
      privateKey: privateKey.toString("hex"),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    .run();
  store.database
    .insert(schema.apiTokens)
    .values({
      id: "cli-token",
      userId: "cli-author",
      name: "CLI tests",
      tokenHash: createHash("sha256").update(secret).digest("hex"),
      tokenPrefix: secret.slice(0, 8),
      createdAt: Date.now(),
    })
    .run();
  /** The URL of every request sent to the store. */
  const requests: URL[] = [];
  /** The `Authorization` header of every request, `null` when absent. */
  const authorizations: Array<string | null> = [];
  const fetch = (async (input, init) => {
    const request = new Request(input, init);
    requests.push(new URL(request.url));
    authorizations.push(request.headers.get("authorization"));
    return store.app.fetch(request);
  }) as typeof globalThis.fetch;
  /** Stores a real bundle owned and signed by the author, which the store can sign again. */
  async function seedSignableBundle() {
    const fixture = await readFile(
      resolve(import.meta.dirname, "../../bundler/test/ddb/starkvind_air_purifier.ddb"),
    );
    const bundle = await decode(new Blob([fixture]));
    const id = Buffer.from(bundle.data.hash!).toString("hex");
    const ddfUuid = bundle.data.desc.uuid!;
    bundle.data.signatures = [
      {
        key: new Uint8Array(ecdh.getPublicKey(undefined, "compressed")),
        signature: createSignature(bundle.data.hash!, new Uint8Array(privateKey)),
      },
    ];
    const content = Buffer.from(await encode(bundle).arrayBuffer());
    const now = new Date();
    store.database
      .insert(schema.ddfUuids)
      .values({ id: ddfUuid, date_created: now, owner_id: "cli-author" })
      .run();
    store.database
      .insert(schema.bundles)
      .values({
        id,
        ddf_uuid: ddfUuid,
        date_created: now,
        source_last_modified: bundle.data.desc.last_modified,
        vendor: bundle.data.desc.vendor || "Unknown vendor",
        product: bundle.data.desc.product || "Unknown product",
        version_deconz: bundle.data.desc.version_deconz,
        info: null,
        content,
        content_size: content.length,
        file_count: bundle.data.files.length,
        content_hash: createHash("sha256").update(content).digest("hex"),
      })
      .run();
    store.database
      .insert(schema.signatures)
      .values({
        id: randomUUID(),
        bundle: id,
        key: ecdh.getPublicKey("hex", "compressed"),
        type: "user",
      })
      .run();
    return id;
  }

  return {
    store,
    secret,
    privateKey: privateKey.toString("hex"),
    fetch,
    requests,
    authorizations,
    seedSignableBundle,
  };
}

/** Registers an account on an in-memory store, as the web interface does. */
export async function registerAccount(
  fetch: typeof globalThis.fetch,
  account: { email: string; password: string; username: string },
) {
  const response = await fetch(`${storeUrl}/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-store-request": "1" },
    body: JSON.stringify(account),
  });
  if (!response.ok) throw new Error(`register failed: ${response.status} ${await response.text()}`);
}

export interface CliRunOptions {
  env?: Record<string, string | undefined>;
  fetch?: typeof globalThis.fetch;
  /** What the command reads on stdin. */
  stdin?: string;
  /** Whether stdin, stdout and stderr are terminals. Defaults to none. */
  tty?: boolean | { stdin: boolean; stdout: boolean; stderr: boolean };
  /** Answers to the interactive prompts, in order. A prompt without an answer fails the test. */
  answers?: string[];
  /** The working directory. Defaults to the config directory. */
  cwd?: string;
  /** What an SSDP search finds. Defaults to nothing. */
  ssdp?: Array<{ bridgeId: string; url: string; location: string }>;
  /** Called on each wait, after it is recorded (to unlock a gateway meanwhile…). */
  onSleep?: (ms: number, count: number) => void;
  /** The `WebSocket` class the CLI opens websockets with. Defaults to none. */
  WebSocket?: typeof globalThis.WebSocket;
  /** What the clock reads. Defaults to 2026-12-04 12:03:41, local time. */
  now?: Date;
  /** Called when the CLI sets a timer (`--timeout`); `fire` runs it now. Timers never fire otherwise. */
  onTimer?: (ms: number, fire: () => void) => void;
  /** Called when the CLI listens for Ctrl-C; `interrupt` sends it. */
  onInterrupt?: (interrupt: () => void) => void;
}

/**
 * Runs `ddf-tools` in process with everything injected: no real network,
 * environment, terminal or user config. Each run gets its own config directory
 * unless `DDF_TOOLS_CONFIG_DIR` is given.
 */
export async function runCli(args: string[], options: CliRunOptions = {}) {
  const { runCli: run } = await import("../src/program.js");
  const configDir =
    options.env?.DDF_TOOLS_CONFIG_DIR ?? (await mkdtemp(join(tmpdir(), "ddf-cli-config-")));
  const stdoutChunks: Buffer[] = [];
  let stderr = "";
  const tty =
    typeof options.tty === "object"
      ? options.tty
      : { stdin: !!options.tty, stdout: !!options.tty, stderr: !!options.tty };
  const answers = [...(options.answers ?? [])];
  const prompts: Array<{ message: string; secret: boolean }> = [];
  /** The durations of the SSDP searches and of the waits, in order. */
  const ssdpSearches: number[] = [];
  const sleeps: number[] = [];
  /** The durations of the timers the CLI set, in order. */
  const timers: number[] = [];
  const code = await run(["node", "ddf-tools", ...args], {
    fetch:
      options.fetch ??
      (async () => {
        throw new TypeError("No network in tests");
      }),
    env: { DDF_TOOLS_CONFIG_DIR: configDir, ...options.env },
    stdin: Readable.from(options.stdin === undefined ? [] : [options.stdin]),
    stdout: {
      write: (chunk: string | Uint8Array) => void stdoutChunks.push(Buffer.from(chunk)),
    },
    stderr: { write: (chunk: string | Uint8Array) => void (stderr += String(chunk)) },
    isTTY: tty,
    platform: process.platform,
    homedir: configDir,
    hostname: "test-host",
    cwd: options.cwd ?? configDir,
    prompt: async (message, { secret = false } = {}) => {
      prompts.push({ message, secret });
      const answer = answers.shift();
      if (answer === undefined) throw new Error(`Unexpected prompt: ${message}`);
      return answer;
    },
    discoverSsdp: async ({ duration }) => {
      ssdpSearches.push(duration);
      return options.ssdp ?? [];
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      options.onSleep?.(ms, sleeps.length);
    },
    WebSocket: options.WebSocket,
    now: () => new Date(options.now ?? new Date(2026, 11, 4, 12, 3, 41)),
    setTimer: (ms, callback) => {
      timers.push(ms);
      let active = true;
      options.onTimer?.(ms, () => {
        if (active) callback();
      });
      return () => void (active = false);
    },
    onInterrupt: (callback) => {
      let active = true;
      options.onInterrupt?.(() => {
        if (active) callback();
      });
      return () => void (active = false);
    },
  });
  const stdout = Buffer.concat(stdoutChunks).toString("utf8");
  return {
    code,
    stdout,
    /** stdout as bytes, for binary output. */
    stdoutBytes: Buffer.concat(stdoutChunks),
    stderr,
    prompts,
    ssdpSearches,
    sleeps,
    timers,
    configDir,
    /** stdout parsed as JSON. */
    json: () => JSON.parse(stdout) as unknown,
    /** stderr parsed as JSON. */
    error: () => JSON.parse(stderr) as { error: Record<string, unknown> },
  };
}
