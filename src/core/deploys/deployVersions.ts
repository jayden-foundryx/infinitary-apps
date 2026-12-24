import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { git } from "../workspace/git";
import type { DeployChanges } from "./deployCards";

/** How many changes a card lists before it counts the rest. */
const LISTED = 20;

/**
 * What a deploy reads and writes of the project's git (docs/deploys.md): it
 * proves a version is a commit, lists what it changes, and makes the clean
 * copy of exactly that version which a deploy's own commands run in, apart
 * from the crewmate's working copy.
 */
export class DeployVersions {
  constructor(private readonly folder: string) {}

  async has(repo: string, version: string): Promise<boolean> {
    try {
      return (await git(repo, ["cat-file", "-t", version])).trim() === "commit";
    } catch {
      return false;
    }
  }

  async changes(repo: string, live: string, version: string): Promise<DeployChanges> {
    try {
      const [removed = "", added = ""] = (
        await git(repo, ["rev-list", "--left-right", "--count", `${live}...${version}`])
      )
        .trim()
        .split(/\s+/);
      const log = await git(repo, [
        "log",
        "--format=%H%x09%s",
        `--max-count=${LISTED}`,
        `${live}..${version}`,
      ]);
      const subjects = log
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const tab = line.indexOf("\t");
          return { version: line.slice(0, tab), subject: visible(line.slice(tab + 1)) };
        });
      return { known: true, added: Number(added), removed: Number(removed), subjects };
    } catch {
      return { known: false };
    }
  }

  /** The project's hooks do not run here: they are the repository's own code, and no card showed them. */
  async copy(repo: string, run: string, version: string): Promise<string> {
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    const copy = join(this.folder, run);
    await git(repo, [
      "-c",
      "core.hooksPath=/dev/null",
      "worktree",
      "add",
      "--detach",
      copy,
      version,
    ]);
    return copy;
  }

  async remove(repo: string, copy: string): Promise<void> {
    await git(repo, ["worktree", "remove", "--force", copy]).catch(() => undefined);
    await rm(copy, { recursive: true, force: true }).catch(() => undefined);
  }

  /** Copies an earlier run of the app left; git forgets them by itself once they are gone. */
  async sweep(): Promise<void> {
    for (const left of await readdir(this.folder).catch(() => []))
      await rm(join(this.folder, left), { recursive: true, force: true }).catch(() => undefined);
  }
}

/** A subject is the project's text: characters that hide or reorder others are dropped. */
function visible(subject: string): string {
  return subject.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").slice(0, 200);
}
