import { execFile, spawnSync } from "node:child_process";
import { mkdtemp, readdir } from "node:fs/promises";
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

/** Runs the built `ddf-tools` in a child process, with a throwaway home and config. */
function ddfTools(args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
    execFile(
      process.execPath,
      [binary, ...args],
      {
        env: {
          PATH: process.env.PATH,
          HOME: home,
          USERPROFILE: home,
          XDG_CONFIG_HOME: join(home, ".config"),
          APPDATA: join(home, "AppData"),
        },
      },
      (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, stdout, stderr }),
    );
  });
}

describe("built ddf-tools binary", { timeout: 30_000 }, () => {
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

  it("prints the catalogue and saves settings under XDG_CONFIG_HOME", async () => {
    const catalogue = await ddfTools(["--help", "--json"]);
    const set = await ddfTools(["settings", "set", "output", "json"]);

    expect(JSON.parse(catalogue.stdout)).toMatchObject({ command: "ddf-tools" });
    expect(set.code).toBe(0);
    expect(await readdir(join(home, ".config", "ddf-tools"))).toEqual(["config.json"]);
  });
});
