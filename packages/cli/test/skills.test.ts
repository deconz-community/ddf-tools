import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { runCli } from "./support.js";

/**
 * The agent skills in `skills/` tell agents which commands to run. Every `ddf-tools …` call they
 * quote must exist in the CLI's `--help --json` catalogue, or be listed below with the open slice
 * that adds it.
 */
const skillsDirectory = resolve(import.meta.dirname, "../../../skills");

/** Flags the skills already use, added by a slice that is not merged yet. */
const planned: Array<{ command: string; flag: string; slice: string }> = [
  { command: "ddf-tools validate", flag: "--json", slice: "#176" },
  { command: "ddf-tools bundle", flag: "--json", slice: "#176" },
  { command: "ddf-tools bulk uuid", flag: "--json", slice: "#176" },
];

/** Flags every command understands. */
const universal = new Set(["--help", "-h"]);

interface Entry {
  name: string;
  command: string;
  commands?: Entry[];
  arguments?: Array<{ name: string; variadic?: boolean }>;
  options?: Array<{ name: string; short?: string; flags: string }>;
}

const catalogues = new Map<string, Promise<Entry>>();

function catalogue(path: string[]): Promise<Entry> {
  const key = path.join(" ");
  if (!catalogues.has(key)) {
    catalogues.set(
      key,
      // `--json` first: the older commands only know it as a root option.
      runCli(["--json", ...path, "--help"]).then((result) => {
        expect(result.code).toBe(0);
        return result.json() as Entry;
      }),
    );
  }
  return catalogues.get(key)!;
}

async function skillFiles(directory = skillsDirectory): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await skillFiles(path)));
    else if (entry.name.endsWith(".md")) files.push(path);
  }
  return files;
}

/** Every `ddf-tools …` call quoted in inline code or in a code block, up to a pipe or a comment. */
function quotedCalls(markdown: string): string[] {
  const code = [
    ...[...markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].flatMap((match) =>
      match[1]!.split("\n"),
    ),
    ...[...markdown.replace(/```[\s\S]*?```/g, "").matchAll(/`([^`\n]+)`/g)].map(
      (match) => match[1]!,
    ),
  ];
  return code.flatMap((line) => {
    const start = line.search(/(?:^|\s)ddf-tools(?:\s|$)/);
    if (start === -1) return [];
    // A pipe, a redirection or a shell comment ends the call; `<placeholder>` does not.
    return [
      line
        .slice(start)
        .split(/\s(?:\||>|#|;|&&)/)[0]!
        .trim(),
    ];
  });
}

async function check(call: string): Promise<string[]> {
  const tokens = call.split(/\s+/).slice(1);
  const path: string[] = [];
  let entry = await catalogue([]);
  let index = 0;
  for (; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.startsWith("-") || !entry.commands) break;
    const child = entry.commands.find((command) => command.name === token);
    if (child) {
      path.push(token);
      entry = child;
      continue;
    }
    // A placeholder such as `<module>` stands for any command of the group.
    if (token.startsWith("<")) break;
    return [`\`${call}\`: no command \`${token}\` under \`${entry.command}\``];
  }
  entry = await catalogue(path);
  const options = entry.options ?? [];
  const problems: string[] = [];
  const positionals: string[] = [];
  for (let rest = index; rest < tokens.length; rest++) {
    const token = tokens[rest]!;
    if (!/^-./.test(token)) {
      positionals.push(token);
      continue;
    }
    const flag = token.replace(/=.*$/, "");
    const option = options.find((option) => option.name === flag || option.short === flag);
    // A flag that takes a value consumes the next token.
    if (option && /[<[]/.test(option.flags) && !token.includes("=")) rest++;
    if (
      !option &&
      !universal.has(flag) &&
      !planned.some((plan) => plan.command === entry.command && plan.flag === flag)
    ) {
      problems.push(`\`${call}\`: \`${entry.command}\` has no \`${flag}\``);
    }
  }
  const accepted = entry.arguments ?? [];
  if (!entry.commands && !accepted.at(-1)?.variadic && positionals.length > accepted.length) {
    problems.push(
      `\`${call}\`: \`${entry.command}\` takes ${accepted.length} positional(s), not ${positionals.length}`,
    );
  }
  return problems;
}

// Many catalogue lookups: slow when the whole suite runs at once.
describe("agent skills", { timeout: 60_000 }, () => {
  it("only quote commands and flags that the CLI has", async () => {
    const files = await skillFiles();
    expect(files.length).toBeGreaterThan(0);

    const problems: string[] = [];
    let calls = 0;
    for (const file of files) {
      for (const call of quotedCalls(await readFile(file, "utf8"))) {
        calls++;
        for (const problem of await check(call)) {
          problems.push(`${relative(skillsDirectory, file)}: ${problem}`);
        }
      }
    }

    expect(calls).toBeGreaterThan(20);
    expect(problems).toEqual([]);
  });

  it("list as planned only flags the CLI does not have yet", async () => {
    for (const plan of planned) {
      const entry = await catalogue(plan.command.split(" ").slice(1));
      const names = (entry.options ?? []).map((option) => option.name);
      // Once the slice lands, drop the flag from `planned`.
      expect(names, `${plan.command} ${plan.flag} (${plan.slice})`).not.toContain(plan.flag);
    }
  });

  it("flag an unknown command or flag", async () => {
    expect(await check("ddf-tools store bundel search")).toEqual([
      expect.stringContaining("no command `bundel`"),
    ]);
    expect(await check("ddf-tools store bundle search --vendr")).toEqual([
      expect.stringContaining("has no `--vendr`"),
    ]);
    expect(await check("ddf-tools auth logout <profile>")).toEqual([
      expect.stringContaining("takes 0 positional(s), not 1"),
    ]);
    expect(await check("ddf-tools store bundle search --vendor IKEA -s <url> --json")).toEqual([]);
    expect(await check("ddf-tools store bundle upload a.ddb b/ --state beta")).toEqual([]);
    expect(quotedCalls("Run `echo x | ddf-tools auth login --store --token-stdin`.")).toEqual([
      "ddf-tools auth login --store --token-stdin",
    ]);
  });
});
