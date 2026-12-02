import { createHash, createECDH } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Command } from "@commander-js/extra-typings";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { decode, encode, sign } from "../../bundler/index.js";
import { createTestStore } from "../../../apps/store/test/support.js";
import * as schema from "../../../apps/store/src/db/schema.js";
import { registerUploadCommands } from "../src/upload.js";
import { runCli } from "./support.js";

const stores: Array<ReturnType<typeof createTestStore>> = [];
const fixture = resolve(import.meta.dirname, "../../bundler/test/ddb/starkvind_air_purifier.ddb");

afterEach(() => {
  for (const store of stores.splice(0)) store.client.close();
});

function setup() {
  const store = createTestStore();
  stores.push(store);
  const privateKey = Buffer.alloc(32, 7);
  const ecdh = createECDH("secp256k1");
  ecdh.setPrivateKey(privateKey);
  const publicKey = ecdh.getPublicKey("hex", "compressed");
  const secret = "cli-store-token";
  store.database
    .insert(schema.users)
    .values({
      id: "cli-author",
      email: "cli@example.com",
      passwordHash: "unused",
      username: "cli-author",
      publicKey,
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
  return { store, secret, privateKey };
}

async function signedFixture(privateKey: Buffer) {
  const bundle = await decode(new Blob([await readFile(fixture)]));
  bundle.data.signatures = [];
  return sign(encode(bundle), [{ key: privateKey }]);
}

describe("CLI bundle upload", () => {
  it("uploads one bundle through an in-process store and reports its result", async () => {
    const { store, secret, privateKey } = setup();
    const lines: string[] = [];
    const requests: Request[] = [];
    const command = new Command();
    const signed = await signedFixture(privateKey);
    registerUploadCommands(command, {
      fetch: (async (input, init) => {
        const request = new Request(input, init);
        requests.push(request.clone());
        return store.app.fetch(request);
      }) as typeof fetch,
      readFile: async () => new Uint8Array(await signed.arrayBuffer()),
      out: (line) => lines.push(line),
      error: (line) => lines.push(line),
    });

    await command.parseAsync(
      [
        "node",
        "test",
        "upload",
        fixture,
        "--store-url",
        "http://store.test",
        "--store-token",
        secret,
      ],
      { from: "node" },
    );

    expect(lines.join("\n")).toContain("starkvind_air_purifier.ddb uploaded successfully");
    expect(lines.join("\n")).toContain("(alpha)");
    expect(new URL(requests[0]!.url).searchParams.get("state")).toBe("alpha");
    expect((await requests[0]!.formData()).get("state")).toBeNull();
    const [bundle] = store.client.prepare("SELECT id FROM bundles").all() as Array<{ id: string }>;
    expect(lines.join("\n")).toContain(`/v1/bundles/${bundle!.id}/download`);
  });

  it("supports bulk upload for a directory and reports each result", async () => {
    const { store, secret, privateKey } = setup();
    // The shared fixture directory also holds an invalid-signature bundle, and the stubbed
    // readFile returns the same content for every file, so upload from a directory of our own.
    const directory = await mkdtemp(join(tmpdir(), "ddf-cli-bulk-"));
    await copyFile(fixture, join(directory, "starkvind_air_purifier.ddb"));
    const lines: string[] = [];
    const command = new Command();
    const signed = await signedFixture(privateKey);
    registerUploadCommands(command, {
      fetch: (async (input, init) => store.app.fetch(new Request(input, init))) as typeof fetch,
      readFile: async () => new Uint8Array(await signed.arrayBuffer()),
      out: (line) => lines.push(line),
      error: (line) => lines.push(line),
    });

    await command.parseAsync(
      [
        "node",
        "test",
        "bulk",
        "upload",
        directory,
        "--store-url",
        "http://store.test",
        "--store-token",
        secret,
        "--state",
        "alpha",
      ],
      { from: "node" },
    );

    await rm(directory, { recursive: true, force: true });

    expect(lines.join("\n")).toContain("starkvind_air_purifier.ddb uploaded successfully");
    expect(store.client.prepare("SELECT id FROM bundles").all()).toHaveLength(1);
  });

  it("finds the token in DDF_STORE_TOKEN when --store-token is not given", async () => {
    const { store, secret, privateKey } = setup();
    const lines: string[] = [];
    const authorizations: Array<string | null> = [];
    const command = new Command();
    const signed = await signedFixture(privateKey);
    registerUploadCommands(command, {
      env: { DDF_STORE_URL: "http://store.test", DDF_STORE_TOKEN: secret },
      fetch: (async (input, init) => {
        const request = new Request(input, init);
        authorizations.push(request.headers.get("authorization"));
        return store.app.fetch(request);
      }) as typeof fetch,
      readFile: async () => new Uint8Array(await signed.arrayBuffer()),
      out: (line) => lines.push(line),
      error: (line) => lines.push(line),
    });

    await command.parseAsync(["node", "test", "upload", fixture], { from: "node" });

    expect(authorizations).toEqual([`Bearer ${secret}`]);
    expect(lines.join("\n")).toContain("uploaded successfully");
  });

  it("reports a failure through runCli's exit code and streams, not the process", async () => {
    for (const args of [
      ["upload", "missing.ddb", "--store-token", "t"],
      ["bulk", "upload", "missing", "--store-token", "t"],
    ]) {
      const before = process.exitCode;
      const result = await runCli(args);

      expect(result.code, args.join(" ")).toBe(1);
      expect(result.stderr, args.join(" ")).toContain("Input does not exist: missing");
      expect(process.exitCode).toBe(before);
    }
  });
});
