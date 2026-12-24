import { access, mkdir } from "node:fs/promises";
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
 * holds what is committed there, never the working folder's own changes. A
 * copy that stands is answered as it is, with the sketch in it.
 */
export async function scratchCopy(
  repo: MainSessionRepository & { path: string },
  scratchDir: string,
): Promise<{ dir: string; made: boolean }> {
  const dir = join(scratchDir, folderOf(repo));
  if (await stands(join(dir, ".git"))) return { dir, made: false };
  await mkdir(scratchDir, { recursive: true });
  const { empty } = await cloneProject(repo.path, dir, {
    bare: false,
    timeoutMs: CLONE_TIMEOUT_MS,
  });
  if (!empty) await git(dir, ["remote", "remove", "origin"]);
  return { dir, made: true };
}
