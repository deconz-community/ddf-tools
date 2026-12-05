// Runs after `changeset version` (see the `version` script): every skill that waits for the next
// CLI release (`min-cli-version: "next"`) gets the version just set on the CLI, and the Claude Code
// plugin takes that version too, so its users get the skills with each CLI release.
import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import {
  cliPackage,
  marketplacePath,
  readSkills,
  unreleased,
  withMinCliVersion,
} from "./skills.ts";

const { version } = JSON.parse(await readFile("packages/cli/package.json", "utf8")) as {
  version: string;
};

for (const skill of await readSkills()) {
  if (skill.minCliVersion !== unreleased) continue;
  await writeFile(skill.path, withMinCliVersion(skill, version));
  process.stdout.write(`${skill.path}: min-cli-version ${version}\n`);
}

const marketplace = JSON.parse(await readFile(marketplacePath, "utf8")) as {
  plugins: Array<{ name: string; version?: string }>;
};
for (const plugin of marketplace.plugins) plugin.version = version;
await writeFile(marketplacePath, `${JSON.stringify(marketplace, null, 2)}\n`);
process.stdout.write(`${marketplacePath}: plugin version ${version} (${cliPackage})\n`);
