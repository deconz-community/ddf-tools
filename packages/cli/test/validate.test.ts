import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { runCli } from "./support.js";

const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Two valid generic files, with `extra` files written next to them. */
async function sampleDirectory(extra: Record<string, unknown> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "ddf-cli-validate-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const files = {
    "generic/constants.json": { schema: "constants2.schema.json" },
    "generic/more/constants.json": { schema: "constants2.schema.json" },
    ...extra,
  };
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await writeFile(
      join(directory, name),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return directory;
}

const ESC = String.fromCharCode(27);

describe("validate", { timeout: 30_000 }, () => {
  it("exits 0 with a summary on stdout when every file is valid", async () => {
    const directory = await sampleDirectory();

    const result = await runCli(["validate", "-d", directory]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toBe("All 2 files are valid.\n");
    expect(result.stdout + result.stderr).not.toContain(ESC);
  });

  it("gives the result as JSON on stdout", async () => {
    const directory = await sampleDirectory({
      "skipped.json": { schema: "devcap1.schema.json", ddfvalidate: false },
      "unknown.json": { schema: "other.schema.json" },
    });

    const result = await runCli(["validate", "-d", directory, "--json"]);

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.json()).toEqual({
      validator: expect.any(String),
      checked: 2,
      skipped: [
        { file: join(directory, "skipped.json"), reason: "ddfvalidate_false" },
        { file: join(directory, "unknown.json"), reason: "unknown_schema" },
      ],
      errors: [],
    });
  });

  it("exits 1 with each invalid file in the result and one JSON error on stderr", async () => {
    const directory = await sampleDirectory({
      "broken.json": "{ not json",
      "invalid.json": { schema: "devcap1.schema.json", manufacturername: 3 },
    });

    const result = await runCli(["--json", "validate", "-d", directory]);

    expect(result.code).toBe(1);
    const data = result.json() as { errors: Array<{ file: string; message: string }> };
    expect(data.errors.map(({ file }) => file).sort()).toEqual([
      join(directory, "broken.json"),
      join(directory, "invalid.json"),
    ]);
    expect(result.stderr.trim().split("\n")).toHaveLength(1);
    expect(result.error().error).toEqual({
      kind: "validation",
      code: "validation_failed",
      message: "2 files are invalid.",
      hint: expect.any(String),
    });
  });

  it("reports invalid files on stderr in human mode, without colors off a terminal", async () => {
    const directory = await sampleDirectory({ "broken.json": "{ not json" });

    const result = await runCli(["validate", "-d", directory], { env: { NO_COLOR: "1" } });

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(join(directory, "broken.json"));
    expect(result.stderr).toContain("Error: 1 file is invalid.");
    expect(result.stderr).not.toContain(ESC);
  });

  it("exits 2 when the directory does not exist or holds no JSON file", async () => {
    const empty = await mkdtemp(join(tmpdir(), "ddf-cli-validate-empty-"));
    cleanups.push(() => rm(empty, { recursive: true, force: true }));

    const missing = await runCli(["validate", "-d", join(empty, "missing"), "--json"]);
    const none = await runCli(["validate", "-d", empty, "--json"]);

    expect([missing.code, missing.stdout]).toEqual([2, ""]);
    expect(missing.error().error).toMatchObject({ kind: "usage", code: "path_not_found" });
    expect([none.code, none.stdout]).toEqual([2, ""]);
    expect(none.error().error).toMatchObject({ kind: "usage", code: "no_files" });
  });
});
