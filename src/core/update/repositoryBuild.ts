import { join } from "node:path";
import { z } from "zod";
import type { HostAppInfo } from "../host";
import { readIndexFile } from "../selfSource/resolve";
import { releaseSource } from "./releaseSource";

/**
 * Which update source a packaged app reads (docs/alpha.md, "Updates built on
 * this Mac"): the published releases, or the repository it was built from.
 * The build records its repository and commit in `self-map.json`
 * (`scripts/generate-self-source.mjs`), and this is the one reader of that
 * record for updates, so every path - the check, the install, following
 * another computer, a build for another system - agrees.
 */

/** The branch of its repository a locally built app follows. */
export const FOLLOWED_BRANCH = "main";

export type RepositoryBuild = {
  /** `owner/name` on GitHub. */
  repository: string;
  /** The full commit it was made from. */
  commit: string;
};

const recordSchema = z.object({
  commit: z.string().regex(/^[a-f0-9]{40}$/),
  repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
});

/** The build's own record, or null when it has none that can be read. */
export function readBuildRecord(resourcesDir: string): RepositoryBuild | null {
  try {
    const parsed = recordSchema.safeParse(readIndexFile(join(resourcesDir, "self-map.json")));
    return parsed.success
      ? { repository: parsed.data.repository, commit: parsed.data.commit }
      : null;
  } catch {
    return null;
  }
}

export type BuiltHere = { build: RepositoryBuild | null };

/**
 * Null for a run from source and for a published release, which read the
 * release source. Otherwise this app was built from a repository and never
 * reads a release: a local package (the development flavor), or any package
 * whose record names a repository other than the one releases come from.
 * `build` is null when a local package has no record to follow.
 */
export function builtHere(
  app: Pick<HostAppInfo, "packaged"> & Partial<Pick<HostAppInfo, "flavor" | "resourcesDir">>,
): BuiltHere | null {
  if (!app.packaged) return null;
  const build = app.resourcesDir ? readBuildRecord(app.resourcesDir) : null;
  if (app.flavor === "dev") return { build };
  return build && build.repository.toLowerCase() !== releaseSource.repository.toLowerCase()
    ? { build }
    : null;
}
