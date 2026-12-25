import { access, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { MainSessionRepository } from "../prompts/mainSession";
import { cloneProject } from "../workspace/clone";
import { git } from "../workspace/git";

const CLONE_TIMEOUT_MS = 10 * 60_000;

/** Whether a file or folder is there now, asked off the main thread. */
export const stands = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** A folder name for a repository, safe on every system and one for each repository. */
function folderOf(repo: MainSessionRepository): string {
  const words = repo.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  return `${words || "repository"}-${repo.id.slice(0, 8)}`;
}

/**
 * The main session's own copy of a repository (docs/main-sessions.md,
 * "What it can reach"): cloned from the folder on this computer, so nothing is
 * fetched, and left with no remote, so a plain push has nowhere to go. It
 * holds what is committed there, never the working folder's own changes, and
 * shares no file with it: git's own local clone would name the same object
 * files twice, and a write through the copy's name would change the project's.
 * It is made in `staging`, which the session cannot write, and moved in whole,
 * so none of its programs can turn the clone elsewhere. A copy that stands is
 * answered as it is, with the sketch in it.
 */
export async function scratchCopy(
  repo: MainSessionRepository & { path: string },
  scratchDir: string,
  staging: string,
): Promise<{ dir: string; made: boolean }> {
  const dir = join(scratchDir, folderOf(repo));
  if (await stands(join(dir, ".git"))) return { dir, made: false };
  await mkdir(scratchDir, { recursive: true });
  await mkdir(staging, { recursive: true });
  const room = await mkdtemp(join(staging, "copy-"));
  try {
    const made = join(room, "copy");
    const { empty } = await cloneProject(repo.path, made, {
      bare: false,
      timeoutMs: CLONE_TIMEOUT_MS,
      ownObjects: true,
    });
    if (!empty) await git(made, ["remote", "remove", "origin"]);
    await rename(made, dir).catch(() => {
      // i18n-exempt: a refusal served to the main session's model
      throw new Error(`Something else stands at ${dir}. Remove it and ask again.`);
    });
  } finally {
    await rm(room, { recursive: true, force: true });
  }
  return { dir, made: true };
}
