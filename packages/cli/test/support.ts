import { createHash, createECDH } from "node:crypto";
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
