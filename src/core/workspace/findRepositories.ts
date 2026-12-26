import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import type { FoundRepositories, FoundRepository, RepoView } from "@shared/repos";

/** How far below the chosen folder it looks, and how much it reads before it stops. */
const DEPTH = 5;
const FOLDERS_MAX = 20_000;
const FOUND_MAX = 200;
const AT_ONCE = 16;
/** Folders that hold other people's code, never a repository of the captain's own. */
// i18n-exempt: folder names on disk
const SKIPPED = new Set(["node_modules", "vendor", "Pods", "Library"]);

/**
 * The git repositories under a folder the captain picked (docs/fleet.md,
 * "Adding several from a folder"): each folder with a `.git` folder of its
 * own, and nothing inside one. A linked worktree or a submodule, whose
 * `.git` is a file, belongs to another repository. It follows no link, reads
 * only names and changes nothing.
 */
export async function findRepositories(
  folder: string,
  added: readonly Pick<RepoView, "id" | "path">[],
  bounds = { depth: DEPTH, folders: FOLDERS_MAX, found: FOUND_MAX },
): Promise<FoundRepositories> {
  const asked = folder.trim();
  const root = resolve(homedir(), asked.replace(/^~(?=$|[\\/])/, homedir()));
  const real = (path: string) => realpath(path).catch(() => path);
  const known = new Map(
    await Promise.all(added.map(async ({ id, path }) => [await real(path), id] as const)),
  );
  const found: FoundRepository[] = [];
  let read = 0;
  let more = false;
  let level = [root];
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth > bounds.depth) {
      more = true;
      break;
    }
    const next: string[] = [];
    while (level.length > 0) {
      if (read >= bounds.folders || found.length >= bounds.found) {
        more = true;
        break;
      }
      const batch = level.splice(0, AT_ONCE);
      read += batch.length;
      const listed = await Promise.all(
        batch.map((path) =>
          readdir(path, { withFileTypes: true }).catch(() => {
            // A folder below that cannot be opened holds nothing to offer; the chosen one is said.
            if (path === root) throw new Error(m.findRepositoriesUnreadable({ folder: root }));
            return [];
          }),
        ),
      );
      for (const [index, entries] of listed.entries()) {
        const path = batch[index];
        if (path === undefined) continue;
        if (entries.some((entry) => entry.name === ".git" && entry.isDirectory())) {
          const repoId = known.get(await real(path));
          found.push({ path, name: basename(path) || path, ...(repoId ? { repoId } : {}) });
          continue;
        }
        for (const entry of entries)
          if (entry.isDirectory() && !entry.name.startsWith(".") && !SKIPPED.has(entry.name))
            next.push(join(path, entry.name));
      }
    }
    if (more) break;
    level = next;
  }
  return {
    folder: root,
    found: found
      .slice(0, bounds.found)
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    ...(more ? { more: true } : {}),
  };
}
