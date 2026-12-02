import { createHash, createECDH } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { vi } from "vite-plus/test";
import { createTestStore } from "../../../apps/store/test/support.js";
import * as schema from "../../../apps/store/src/db/schema.js";

export const storeUrl = "http://store.test";

/** An in-memory store with one author who owns a store token and a signing key. */
export function createStoreWithAuthor() {
  const store = createTestStore();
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
  const fetch = (async (input, init) => {
    const request = new Request(input, init);
    requests.push(new URL(request.url));
    return store.app.fetch(request);
  }) as typeof globalThis.fetch;
  return { store, secret, privateKey: privateKey.toString("hex"), fetch, requests };
}

/**
 * Records what a command prints: `console.log`/`console.error` and the spinner,
 * which writes to stderr. Colors are stripped.
 */
export function captureOutput() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const errors: unknown[] = [];
  const text = (args: unknown[]) =>
    stripVTControlCharacters(args.map((arg) => String(arg)).join(" "));
  const spies = [
    vi.spyOn(console, "log").mockImplementation((...args) => void stdout.push(text(args))),
    vi.spyOn(console, "warn").mockImplementation((...args) => void stderr.push(text(args))),
    vi.spyOn(console, "error").mockImplementation((...args) => {
      errors.push(...args);
      stderr.push(text(args));
    }),
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderr.push(...stripVTControlCharacters(String(chunk)).split("\n").filter(Boolean));
      return true;
    }),
  ];
  return {
    stdout,
    stderr,
    /** Values passed to `console.error`. */
    errors,
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  };
}

export interface CliRunOptions {
  env?: Record<string, string | undefined>;
  fetch?: typeof globalThis.fetch;
  /** What the command reads on stdin. */
  stdin?: string;
  /** Whether stdin, stdout and stderr are terminals. Defaults to none. */
  tty?: boolean;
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
  let stdout = "";
  let stderr = "";
  const tty = options.tty ?? false;
  const code = await run(["node", "ddf-tools", ...args], {
    fetch:
      options.fetch ??
      (async () => {
        throw new TypeError("No network in tests");
      }),
    env: { DDF_TOOLS_CONFIG_DIR: configDir, ...options.env },
    stdin: Readable.from(options.stdin === undefined ? [] : [options.stdin]),
    stdout: { write: (chunk: string) => void (stdout += chunk) },
    stderr: { write: (chunk: string) => void (stderr += chunk) },
    isTTY: { stdin: tty, stdout: tty, stderr: tty },
    platform: process.platform,
    homedir: configDir,
  });
  return {
    code,
    stdout,
    stderr,
    configDir,
    /** stdout parsed as JSON. */
    json: () => JSON.parse(stdout) as unknown,
    /** stderr parsed as JSON. */
    error: () => JSON.parse(stderr) as { error: Record<string, unknown> },
  };
}
