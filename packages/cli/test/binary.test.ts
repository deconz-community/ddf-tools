import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const cliDirectory = resolve(import.meta.dirname, "..");
const binary = join(cliDirectory, "dist/index.js");

let server: Server;
let storeUrl: string;
let home: string;

beforeAll(async () => {
  // The binary imports the bundler and the validator from their own builds.
  const build = spawnSync("vp", ["run", "--filter", '"@deconz-community/cli..."', "build"], {
    cwd: cliDirectory,
    encoding: "utf8",
    shell: true,
  });
  if (build.status !== 0) throw new Error(`vp build failed:\n${build.stdout}\n${build.stderr}`);

  server = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/health") {
      response.end(JSON.stringify({ status: "healthy" }));
    } else if (request.url === "/v1/me" && request.headers.authorization === "Bearer ddf_binary") {
      response.end(
        JSON.stringify({
          id: "u1",
          email: "binary@example.com",
          username: "binary",
          public_key: null,
          private_key: "secret-key",
          is_contributor: false,
          email_verified: true,
          date_created: "2026-01-01T00:00:00.000Z",
          last_login: null,
        }),
      );
    } else if (request.url === "/v1/me") {
      response.statusCode = 401;
      response.end(JSON.stringify({ error: { code: "unauthenticated", message: "Sign in." } }));
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: { code: "bundle_not_found", message: "Not found." } }));
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address() as { port: number };
  storeUrl = `http://127.0.0.1:${address.port}`;
  home = await mkdtemp(join(tmpdir(), "ddf-cli-home-"));
}, 60_000);

afterAll(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

const GATEWAY_ENV = { DDF_GATEWAY_URL: "http://127.0.0.1:9", DDF_GATEWAY_API_KEY: "0123456789" };

/**
 * A websocket server that accepts the handshake and sends `event`. With
 * `answerClose`, it answers the client's close frame, as deCONZ does; without,
 * it never answers.
 */
async function startWebsocket(event: unknown, { answerClose }: { answerClose: boolean }) {
  const server = createServer();
  const sockets: Array<{ destroy(): void }> = [];
  server.on("upgrade", (request, socket) => {
    sockets.push(socket);
    const accept = createHash("sha1")
      .update(`${String(request.headers["sec-websocket-key"])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    const payload = Buffer.from(JSON.stringify(event));
    socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
    socket.on("data", (frame: Buffer) => {
      if (answerClose && (frame[0]! & 0x0f) === 0x8) socket.end(Buffer.from([0x88, 0x00]));
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  return {
    url: `ws://127.0.0.1:${port}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((done) => server.close(done));
    },
  };
}

/** Runs the built `ddf-tools` in a child process, with a throwaway home and config. */
function ddfTools(args: string[], stdin = "", env: Record<string, string> = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
    const child = execFile(
      process.execPath,
      [binary, ...args],
      {
        // A child still running after this is killed, so a hang fails the test instead of stalling it.
        timeout: 20_000,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          USERPROFILE: home,
          XDG_CONFIG_HOME: join(home, ".config"),
          APPDATA: join(home, "AppData"),
          ...env,
        },
      },
      (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, stdout, stderr }),
    );
    child.stdin?.end(stdin);
  });
}

describe("built ddf-tools binary", { timeout: 30_000 }, () => {
  it("exits quietly when the reader closes stdout early (ddf-tools --help | head)", async () => {
    const child = spawn(process.execPath, [binary, "--help", "--json"], {
      env: { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, ".config") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    // The reader is gone before the CLI writes anything: every write fails with EPIPE.
    child.stdout.destroy();
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const code = await new Promise<number | null>((done) => child.on("close", done));

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
  });

  it("exits 0 with only the data on stdout", async () => {
    const result = await ddfTools(["store", "health", "get", "--json", "-s", storeUrl]);

    expect(result).toEqual({ code: 0, stdout: '{\n  "status": "healthy"\n}\n', stderr: "" });
  });

  it("exits 4 with the JSON error on stderr and nothing on stdout", async () => {
    const result = await ddfTools(["store", "bundle", "get", "missing", "--json", "-s", storeUrl]);

    expect(result.code).toBe(4);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { kind: "store", code: "bundle_not_found" },
    });
  });

  it("exits 5 when the store is unreachable", async () => {
    const result = await ddfTools(["store", "health", "get", "--json", "-s", "http://127.0.0.1:9"]);

    expect(result.code).toBe(5);
    expect(result.stdout).toBe("");
  });

  it("saves a store account from stdin, then uses it and masks its private key", async () => {
    const interactive = await ddfTools(["auth", "login", "--store", "--url", storeUrl, "--json"]);
    const login = await ddfTools(
      ["auth", "login", "--store", "--token-stdin", "--url", storeUrl],
      "ddf_binary\n",
    );
    const token = await ddfTools(["auth", "token", "--store"]);
    const account = await ddfTools(["store", "account", "get", "--json"]);

    expect(interactive.code).toBe(2);
    expect(login.code, login.stderr).toBe(0);
    expect(token).toEqual({ code: 0, stdout: "ddf_binary\n", stderr: "" });
    expect(JSON.parse(account.stdout)).toMatchObject({
      username: "binary",
      private_key: "********",
    });
  });

  it("lists gateway profiles as JSON and exits 2 from a gateway login without a URL", async () => {
    const list = await ddfTools(["auth", "list", "--json"]);
    const login = await ddfTools(["auth", "login", "--json"]);

    expect(list).toEqual({ code: 0, stdout: '{\n  "gateway": []\n}\n', stderr: "" });
    expect(login.code).toBe(2);
    expect(login.stdout).toBe("");
    expect(JSON.parse(login.stderr)).toMatchObject({
      error: { kind: "usage", code: "url_required", hint: expect.stringContaining("--url") },
    });
  });

  it("prints the catalogue and saves settings under XDG_CONFIG_HOME", async () => {
    const catalogue = await ddfTools(["--help", "--json"]);
    const set = await ddfTools(["settings", "set", "output", "json"]);

    expect(JSON.parse(catalogue.stdout)).toMatchObject({ command: "ddf-tools" });
    expect(set.code).toBe(0);
    expect(await readdir(join(home, ".config", "ddf-tools"))).toEqual(["config.json"]);
  });

  it("exits 1 from validate with the result on stdout and one JSON error line on stderr", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ddf-cli-binary-validate-"));
    await writeFile(join(directory, "broken.json"), "{ not json");

    const result = await ddfTools(["validate", "-d", directory, "--json"]);

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      errors: [{ file: join(directory, "broken.json") }],
    });
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { kind: "validation", code: "validation_failed" },
    });
  });

  it("exits 5 from bulk uuid when the store is unreachable, with nothing on stdout", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ddf-cli-binary-uuid-"));
    await writeFile(join(directory, "ddf.json"), JSON.stringify({ schema: "devcap1.schema.json" }));

    const result = await ddfTools([
      "bulk",
      "uuid",
      directory,
      "-s",
      "http://127.0.0.1:9",
      "--output",
      "human",
    ]);
    const json = await ddfTools(["--json", "bulk", "uuid", directory, "-s", "http://127.0.0.1:9"]);

    expect([result.code, result.stdout]).toEqual([5, ""]);
    expect(result.stderr).toContain("Error:");
    expect([json.code, json.stdout]).toEqual([5, ""]);
    expect(JSON.parse(json.stderr)).toMatchObject({ error: { kind: "network" } });
  });

  it("exits 7 from watch --until when --timeout comes first", async () => {
    // Sends one event that does not match.
    const sent = { t: "event", e: "changed", r: "lights", id: "2", state: { on: false } };
    const websocket = await startWebsocket(sent, { answerClose: true });

    try {
      const result = await ddfTools(
        [
          "gateway",
          "watch",
          "--json",
          "--websocket-url",
          websocket.url,
          "--until",
          "state.on=true",
          "--timeout",
          "1s",
        ],
        "",
        GATEWAY_ENV,
      );

      expect(result.code, result.stderr).toBe(7);
      expect(JSON.parse(result.stdout)).toEqual(sent);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { kind: "until-not-met", code: "until_not_met" },
      });
    } finally {
      await websocket.close();
    }
  });

  it("exits soon after watch ends, even when the server never answers the close", async () => {
    const sent = { t: "event", e: "changed", r: "lights", id: "2", state: { on: true } };
    const websocket = await startWebsocket(sent, { answerClose: false });

    try {
      const started = Date.now();
      const result = await ddfTools(
        ["gateway", "watch", "--json", "--websocket-url", websocket.url, "--count", "1"],
        "",
        GATEWAY_ENV,
      );
      const elapsed = Date.now() - started;

      expect(result.code, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(sent);
      expect(elapsed).toBeLessThan(5000);
    } finally {
      await websocket.close();
    }
  });
});
