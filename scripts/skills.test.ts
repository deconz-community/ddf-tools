import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { describe, expect, it } from "vite-plus/test";

const scripts = import.meta.dirname;

/** A throwaway copy of the repository layout the scripts read: skills, CLI, changesets, marketplace. */
async function repository(options: {
  skills: Record<string, string>;
  changesets?: Record<string, string>;
  cliVersion?: string;
}) {
  const root = await mkdtemp(join(tmpdir(), "ddf-skills-"));
  const files: Record<string, string> = {
    "packages/cli/package.json": JSON.stringify({
      name: "@deconz-community/cli",
      version: options.cliVersion ?? "2.1.0",
    }),
    ".claude-plugin/marketplace.json": `${JSON.stringify(
      {
        name: "ddf-tools",
        owner: { name: "deconz-community" },
        plugins: [{ name: "ddf-tools", source: "./", version: "2.0.0" }],
      },
      null,
      2,
    )}\n`,
    ".changeset/README.md": "# Changesets\n",
    ...Object.fromEntries(
      Object.entries(options.skills).map(([name, body]) => [`skills/${name}/SKILL.md`, body]),
    ),
    ...Object.fromEntries(
      Object.entries(options.changesets ?? {}).map(([name, body]) => [`.changeset/${name}`, body]),
    ),
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

function skill(name: string, version: string, extra = "") {
  return `---\nname: ${name}\ndescription: Use the CLI for ${name}.\nmetadata:\n  min-cli-version: "${version}"\n---\n\nRun the next step.${extra}\n`;
}

function changeset(bumps: string) {
  return `---\n${bumps}\n---\n\nSome change.\n`;
}

function run(script: string, root: string, args: string[] = []) {
  const result = spawnSync(process.execPath, [resolve(scripts, script), ...args], {
    cwd: root,
    encoding: "utf8",
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("sync-skill-versions", () => {
  it("replaces next with the CLI version and leaves released versions alone", async () => {
    const root = await repository({
      skills: {
        "ddf-tools": skill("ddf-tools", "next"),
        "ddf-tools-store": skill("ddf-tools-store", "2.0.0"),
      },
      cliVersion: "2.1.0",
    });

    const result = run("sync-skill-versions.ts", root);

    expect(result.code).toBe(0);
    expect(await readFile(join(root, "skills/ddf-tools/SKILL.md"), "utf8")).toBe(
      skill("ddf-tools", "2.1.0"),
    );
    expect(await readFile(join(root, "skills/ddf-tools-store/SKILL.md"), "utf8")).toBe(
      skill("ddf-tools-store", "2.0.0"),
    );
  });

  it("sets the plugin version to the CLI version", async () => {
    const root = await repository({
      skills: { "ddf-tools": skill("ddf-tools", "2.0.0") },
      cliVersion: "2.3.1",
    });

    expect(run("sync-skill-versions.ts", root).code).toBe(0);

    const marketplace = JSON.parse(
      await readFile(join(root, ".claude-plugin/marketplace.json"), "utf8"),
    );
    expect(marketplace.plugins).toEqual([{ name: "ddf-tools", source: "./", version: "2.3.1" }]);
  });
});

describe("check-skills", () => {
  it("passes on released versions", async () => {
    const root = await repository({ skills: { "ddf-tools": skill("ddf-tools", "2.0.0") } });

    expect(run("check-skills.ts", root)).toMatchObject({ code: 0 });
    expect(run("check-skills.ts", root, ["--release"])).toMatchObject({ code: 0 });
  });

  it("refuses next without a minor or major changeset on the CLI", async () => {
    const without = await repository({ skills: { "ddf-tools": skill("ddf-tools", "next") } });
    const patch = await repository({
      skills: { "ddf-tools": skill("ddf-tools", "next") },
      changesets: {
        "fix.md": changeset('"@deconz-community/cli": patch'),
        "other.md": changeset('"@deconz-community/ddf-bundler": major'),
      },
    });

    for (const root of [without, patch]) {
      const result = run("check-skills.ts", root);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("skills/ddf-tools/SKILL.md");
      expect(result.stderr).toContain("minor or major changeset");
    }
  });

  it("accepts next with a minor or major changeset on the CLI", async () => {
    for (const bump of ["minor", "major"]) {
      const root = await repository({
        skills: { "ddf-tools": skill("ddf-tools", "next") },
        changesets: {
          "feature.md": changeset(
            `"@deconz-community/ddf-bundler": patch\n'@deconz-community/cli': ${bump}`,
          ),
        },
      });

      expect(run("check-skills.ts", root)).toMatchObject({ code: 0 });
    }
  });

  it("refuses next and TBD before publishing", async () => {
    const next = await repository({
      skills: { "ddf-tools": skill("ddf-tools", "next") },
      changesets: { "feature.md": changeset('"@deconz-community/cli": minor') },
    });
    const tbd = await repository({ skills: { "ddf-tools": skill("ddf-tools", "2.0.0", " TBD.") } });

    for (const root of [next, tbd]) {
      const result = run("check-skills.ts", root, ["--release"]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("skills/ddf-tools/SKILL.md");
    }
  });

  it("refuses a skill whose frontmatter is not a valid Agent Skill", async () => {
    const cases = [
      skill("ddf-tools", "TBD"),
      skill("ddf-tools", "2.0"),
      skill("other-name", "2.0.0"),
      skill("ddf-tools", "2.0.0").replace(/description: .*\n/, ""),
      "# No frontmatter\n",
    ];
    for (const body of cases) {
      const root = await repository({ skills: { "ddf-tools": body } });
      const result = run("check-skills.ts", root);
      expect(result.code, body).toBe(1);
      expect(result.stderr).toContain("skills/ddf-tools/SKILL.md");
    }
  });
});
