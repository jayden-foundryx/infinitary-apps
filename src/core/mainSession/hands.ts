import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { CrewApproval } from "@shared/approvalMode";
import { bundledGit, hostEnv } from "../hostEnv";
import type { JobManager } from "../jobs/jobManager";
import type { AppPaths } from "../paths";
import type { ActionGateAsk } from "../policy/gateCall";
import type { ConfinedReads, SessionBinding } from "../session/session";
import type { BoundTool } from "../session/tools";
import { type Boundary, findBoundary } from "./boundary";
import { confinedEnv, writeShims } from "./confinedEnv";
import { isOwnFolder, placesOf, Reach } from "./places";
import { workTools } from "./workTools";

/** One main session's folders under `mainSessionScratchDir`; it writes `copies` and `temp` alone. */
export function sessionFolders(root: string, id: string) {
  const own = join(root, id);
  return {
    /** Where the backend's program starts, holding the rest. */
    own,
    copies: join(own, "copies"),
    temp: join(own, "tmp"),
    /** The backend's program keeps its own temporary files here. */
    client: join(own, "client"),
    /** The programs that answer with a refusal (`writeShims`). */
    shims: join(own, "shims"),
    /** A long command's whole output. */
    output: join(own, "output"),
    /** Where a copy is made before it moves in. */
    staging: join(own, "staging"),
  };
}

/**
 * Finds the wall of this computer, once it holds for good: one that does
 * not is tried again at the next open, since the captain may have installed
 * what it needs.
 */
export function boundaryFinder(root: string, find = findBoundary): () => Promise<Boundary> {
  let tried: Promise<Boundary> | undefined;
  return async () => {
    tried ??= find(root);
    const found = await tried;
    if (!found.holds) tried = undefined;
    return found;
  };
}

/**
 * What one main session can touch, made ready at each open: its folders,
 * the rule its backend's reads ask, and its shell and file tools.
 */
export async function sessionHands(input: {
  id: string;
  owner: string;
  paths: Pick<AppPaths, "mainSessionScratchDir" | "attachmentsDir" | "userData">;
  repositories: readonly string[];
  runtime: SessionBinding["backend"];
  boundary: Boundary;
  jobs: Pick<JobManager, "run">;
  approval: () => CrewApproval;
  actionGate?: ActionGateAsk;
  /** The captain's home folder (tests); absent reads it. */
  home?: string;
}): Promise<{ reads: ConfinedReads; tools: BoundTool[] }> {
  const folders = sessionFolders(input.paths.mainSessionScratchDir, input.id);
  const { own, copies, temp, client, shims, output } = folders;
  for (const dir of [copies, temp, client, output]) await mkdir(dir, { recursive: true });
  // i18n-exempt: a fault kept in the log; the conversation shows why it paused
  for (const dir of [copies, temp])
    if (!(await isOwnFolder(dir))) throw new Error(`${dir} is not a folder of its own.`);
  // The session may have put anything here since: only a missing folder is made.
  await mkdir(join(temp, "home")).catch(() => undefined);
  await writeShims(shims);
  const git = bundledGit();
  const searchPath = hostEnv().PATH;
  const home = input.home ? { home: input.home } : {};
  const places = await placesOf({
    own,
    copies,
    temp,
    repositories: input.repositories,
    readable: [input.paths.attachmentsDir, ...(git ? [git.dir, git.shimDir] : [])],
    userData: input.paths.userData,
    ...home,
    ...(searchPath ? { searchPath } : {}),
  });
  const reach = new Reach(places, { cwd: own, ...home, writable: [copies, temp] });
  return {
    reads: { readRefusal: (path, search) => reach.readRefusal(path, search) },
    tools: workTools({
      owner: input.owner,
      runtime: input.runtime,
      copies,
      places,
      reach,
      boundary: input.boundary,
      env: await confinedEnv({ temp, shims, ...home }),
      outputDir: output,
      jobs: input.jobs,
      approval: input.approval,
      ...(input.actionGate ? { actionGate: input.actionGate } : {}),
    }),
  };
}
