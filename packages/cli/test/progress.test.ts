import { describe, expect, it } from "vite-plus/test";
import { createProgress } from "../src/core/progress.js";
import { processRuntime, type CliRuntime } from "../src/core/runtime.js";

/** SGR sequences: colors, bold, dim… (cursor moves and line clears are not colors). */
const SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`);

function runtime(tty: boolean, env: Record<string, string> = {}) {
  let stderr = "";
  let stdout = "";
  const value: CliRuntime = {
    ...processRuntime(),
    env,
    stdout: { write: (chunk) => void (stdout += String(chunk)) },
    // On a terminal, a stream like process.stderr: ora needs its cursor methods.
    stderr: Object.assign(
      { write: (chunk: string | Uint8Array) => void (stderr += String(chunk)) },
      tty ? { isTTY: true, cursorTo() {}, moveCursor() {}, clearLine() {} } : {},
    ),
    isTTY: { stdin: tty, stdout: tty, stderr: tty },
  };
  return { value, output: () => ({ stdout, stderr }) };
}

function exercise(progress: ReturnType<typeof createProgress>) {
  progress.start("Working");
  progress.info("A note");
  progress.warn("A warning");
  progress.succeed("Done");
  progress.fail("Failed");
  progress.stop();
}

describe("progress", () => {
  it("writes only the outcome lines off a terminal, on stderr, without colors", () => {
    const { value, output } = runtime(false);

    exercise(createProgress(value, "human"));

    expect(output()).toEqual({
      stdout: "",
      stderr: "ℹ A note\n⚠ A warning\n✔ Done\n✖ Failed\n",
    });
  });

  it("colors a terminal, unless NO_COLOR is set", () => {
    const colored = runtime(true);
    const plain = runtime(true, { NO_COLOR: "1" });

    exercise(createProgress(colored.value, "human"));
    exercise(createProgress(plain.value, "human"));

    expect(colored.output().stderr).toMatch(SGR);
    expect(plain.output().stderr).not.toMatch(SGR);
    expect(plain.output().stderr).toContain("✔ Done");
    expect(colored.output().stdout + plain.output().stdout).toBe("");
  });

  it("writes nothing in JSON", () => {
    const { value, output } = runtime(true);

    exercise(createProgress(value, "json"));

    expect(output()).toEqual({ stdout: "", stderr: "" });
  });
});
