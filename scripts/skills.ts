// Shared by the skill scripts. They run from the repository root, with plain `node` (type stripping).
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export const cliPackage = "@deconz-community/cli";
export const marketplacePath = ".claude-plugin/marketplace.json";

/** The `min-cli-version` an author writes when the skill needs a CLI that is not released yet. */
export const unreleased = "next";

export const semver = /^\d+\.\d+\.\d+$/;

const minCliVersionLine = /^(\s+min-cli-version:\s*)["']?([^"'\s]*)["']?\s*$/m;

export interface Skill {
  /** Repository-relative path of the `SKILL.md`. */
  path: string;
  directory: string;
  content: string;
  /** The raw frontmatter, `undefined` when the file has none. */
  frontmatter?: string;
  name?: string;
  description?: string;
  minCliVersion?: string;
}

/** Every `skills/<name>/SKILL.md` under the current directory. */
export async function readSkills(): Promise<Skill[]> {
  const entries = await readdir("skills", { withFileTypes: true });
  const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  return Promise.all(
    directories.sort().map(async (directory) => {
      const path = join("skills", directory, "SKILL.md");
      const content = await readFile(path, "utf8");
      const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(content)?.[1];
      const field = (name: string) =>
        frontmatter && new RegExp(`^${name}:\\s*(.+)$`, "m").exec(frontmatter)?.[1]?.trim();
      return {
        path,
        directory,
        content,
        frontmatter,
        name: field("name"),
        description: field("description"),
        minCliVersion: frontmatter && minCliVersionLine.exec(frontmatter)?.[2],
      };
    }),
  );
}

/** The skill with its `min-cli-version` set to `version`. */
export function withMinCliVersion(skill: Skill, version: string): string {
  return skill.content.replace(minCliVersionLine, `$1"${version}"`);
}

/** The bump each pending changeset gives the CLI (`patch`, `minor` or `major`). */
export async function pendingCliBumps(): Promise<string[]> {
  const files = (await readdir(".changeset")).filter(
    (file) => file.endsWith(".md") && file !== "README.md",
  );
  const bumps = await Promise.all(
    files.map(async (file) => {
      const content = await readFile(join(".changeset", file), "utf8");
      const frontmatter = /^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? "";
      const line = frontmatter
        .split("\n")
        .map((entry) => /^\s*["']?([^"':]+)["']?\s*:\s*(\w+)\s*$/.exec(entry))
        .find((match) => match?.[1] === cliPackage);
      return line?.[2];
    }),
  );
  return bumps.filter((bump): bump is string => !!bump);
}
