// Checks the agent skills in `skills/`.
// - On every pull request: each skill has a valid Agent Skills frontmatter, and a
//   `min-cli-version` that is a released version, or `next` with a pending minor or major
//   changeset on the CLI (the release that `sync-skill-versions` will write in its place).
// - With `--release`, before `changeset publish`: no `next` and no `TBD` is left.
import process from "node:process";
import { cliPackage, pendingCliBumps, readSkills, semver, unreleased } from "./skills.ts";

const release = process.argv.includes("--release");
const problems: string[] = [];
const cliBumps = await pendingCliBumps();

for (const skill of await readSkills()) {
  const problem = (message: string) => problems.push(`${skill.path}: ${message}`);
  if (!skill.frontmatter) {
    problem("missing the frontmatter (name, description, metadata.min-cli-version)");
    continue;
  }
  if (skill.name !== skill.directory)
    problem(`name must be "${skill.directory}", like its directory`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(skill.directory) || skill.directory.length > 64) {
    problem("the name takes at most 64 lowercase letters, digits and hyphens");
  }
  if (!skill.description) problem("missing a description");
  else if (skill.description.length > 1024) problem("the description exceeds 1024 characters");

  const version = skill.minCliVersion;
  if (version === unreleased) {
    if (release) problem(`min-cli-version is still "${unreleased}": run the version script`);
    else if (!cliBumps.some((bump) => bump === "minor" || bump === "major")) {
      problem(
        `min-cli-version "${unreleased}" needs a minor or major changeset on ${cliPackage} (vp run change)`,
      );
    }
  } else if (!version || !semver.test(version)) {
    problem(`min-cli-version must be a full version such as "2.0.0", or "${unreleased}"`);
  }
  if (release && /\bTBD\b/.test(skill.content)) problem("still contains TBD");
}

if (problems.length > 0) {
  process.stderr.write(`${problems.join("\n")}\n`);
  process.exitCode = 1;
}
