import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CrewCore } from "./crewCore";

/**
 * Leftover task branches (INF-3060 finding 6; docs/task-record.md, fleet
 * hygiene): a task branch no live task explains - one marked as a task's,
 * or named `fm/task-*` (`taskBranches.ts`). Boot once wrote
 * them as a feed line at every start, with nothing to click. Now boot
 * retires them the way a closed task's branch goes: whatever each holds
 * that never landed is saved on its task's hidden kept ref, then the branch
 * is deleted (captain: "we should not bother users with things that the
 * crew can take care of and doesn't really need user judgment"). Nothing is
 * said about a branch that went; answers each one that stays, with why.
 *
 * A project's folder may be another install's project too, such as the
 * released app's beside a development copy, and a task branch there with no
 * record here is as likely that install's live work. So in a project only a
 * task this install's own record holds shows its branch is this install's; any
 * other is left alone, in silence. The default workspace is inside this
 * install's data folder, so every task branch there is its own.
 */
export async function retireLeftoverBranches(core: CrewCore): Promise<string[]> {
  const repoDirs = new Map<string, string>();
  if (existsSync(join(core.options.paths.defaultWorkspaceDir, ".git")))
    repoDirs.set(core.options.paths.defaultWorkspaceDir, "default workspace");
  for (const repo of core.options.repos.list()) repoDirs.set(repo.path, repo.name);
  const kept: string[] = [];
  for (const [repoDir, repoName] of repoDirs) {
    const ownFolder = repoDir === core.options.paths.defaultWorkspaceDir;
    for (const { branch, taskId } of await core.options.workspace.listTaskBranches(repoDir)) {
      const record = core.options.tasks.get(taskId);
      if (!record && !ownFolder) continue;
      if (record && (record.status === "active" || record.workspaceState === "present")) continue;
      const outcome = await core.options.workspace.retireTaskBranch(repoDir, branch, taskId);
      if (outcome.outcome === "kept") kept.push(`${branch} in ${repoName} (${outcome.reason})`);
    }
  }
  return kept;
}
