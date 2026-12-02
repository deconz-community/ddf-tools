import fs from "node:fs/promises";
import path from "node:path";
import { simpleGit } from "simple-git";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T/;

/** How `bundle` dates the files it packs. */
export const FILE_MODIFIED_METHODS = ["gitlog", "mtime", "ctime"] as const;
export type FileModifiedMethod = (typeof FILE_MODIFIED_METHODS)[number];

async function findGitDirectory(filePath: string): Promise<string | undefined> {
  const directoryPath = path.dirname(filePath);
  try {
    await fs.access(path.join(directoryPath, ".git"));
    return directoryPath;
  } catch {
    if (path.dirname(directoryPath) === directoryPath) return undefined;
    return findGitDirectory(directoryPath);
  }
}

interface GitDates {
  /** The date of the last commit that touched each file, by path relative to the repository. */
  dateMap: Map<string, Date>;
  /** The files changed since the last commit. */
  modifiedSet: Set<string>;
}

/**
 * Gives the last modified date of a file: from `git log` (falling back to the
 * mtime for a file outside git, changed or never committed), the mtime, or the
 * ctime. `warn` is told about each fallback, `debug` about each git read.
 */
export function createDateReader(
  method: FileModifiedMethod,
  report: { warn(message: string): void; debug(message: string): void },
) {
  // Storing Promises prevents duplicate git log calls for the same repository.
  const repositories = new Map<string, Promise<GitDates>>();

  function readGitDates(gitDirectory: string): Promise<GitDates> {
    let dates = repositories.get(gitDirectory);
    if (dates) return dates;
    dates = (async () => {
      const git = simpleGit(gitDirectory);
      const [rawLog, status] = await Promise.all([
        git.raw(["log", "--name-only", "--pretty=format:%cI", "--diff-filter=ACRM"]),
        git.status(),
      ]);
      const dateMap = new Map<string, Date>();
      let currentDate: Date | null = null;
      for (const line of rawLog.split("\n")) {
        if (!line) continue;
        if (ISO_DATE_RE.test(line)) currentDate = new Date(line);
        // First occurrence = most recent commit for this file
        else if (currentDate !== null && !dateMap.has(line)) dateMap.set(line, currentDate);
      }
      const modifiedSet = new Set<string>([
        ...status.modified,
        ...status.not_added,
        ...status.created,
        ...status.deleted,
        ...status.renamed.map((r) => (typeof r === "string" ? r : r.to)),
      ]);
      report.debug(`Built git date map for '${gitDirectory}': ${dateMap.size} entries`);
      return { dateMap, modifiedSet };
    })();
    repositories.set(gitDirectory, dates);
    return dates;
  }

  return async function lastModified(filePath: string): Promise<Date> {
    const resolved = path.resolve(filePath);
    switch (method) {
      case "gitlog": {
        const gitDirectory = await findGitDirectory(resolved);
        if (gitDirectory === undefined) {
          report.warn(`No .git directory found for ${resolved}. Using mtime instead.`);
          return (await fs.stat(resolved)).mtime;
        }
        const relative = path.relative(gitDirectory, resolved).split(path.sep).join("/");
        const { dateMap, modifiedSet } = await readGitDates(gitDirectory);
        if (modifiedSet.has(relative)) {
          report.warn(`File modified since last commit for ${resolved}. Using mtime instead.`);
          return (await fs.stat(resolved)).mtime;
        }
        const date = dateMap.get(relative);
        if (date === undefined) {
          report.warn(`No commit found for ${resolved}. Using mtime instead.`);
          return (await fs.stat(resolved)).mtime;
        }
        return date;
      }
      case "mtime":
        return (await fs.stat(resolved)).mtime;
      case "ctime":
        return (await fs.stat(resolved)).atime;
    }
  };
}
