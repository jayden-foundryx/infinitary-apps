import { z } from "zod";
import { FOLLOWED_BRANCH, type RepositoryBuild } from "./repositoryBuild";

/**
 * What the followed branch of a repository has that a commit lacks, read
 * from GitHub's own comparison with no sign-in (docs/alpha.md, "Updates
 * built on this Mac").
 */

export const GITHUB_API = "https://api.github.com";
/** The most changes a status names; the comparison page has them all. */
export const CHANGES_SHOWN = 10;
const PAGE = 100;
/** The newest pages read for the names of the changes. */
const PAGES_READ = 3;
const TIMEOUT_MS = 20_000;

export type MainRead =
  /** The branch is at this commit. */
  | { kind: "same" }
  /** The branch moved on from this commit. */
  | { kind: "ahead"; head: string; behind: number; changes: string[]; more: boolean; page: string }
  /** The branch's history does not have this commit; `head` is absent when the branch has nothing it lacks. */
  | { kind: "apart"; head: string | null; page: string };

const commitSchema = z.object({
  sha: z.string().regex(/^[a-f0-9]{40}$/),
  parents: z.array(z.object({ sha: z.string() })),
  commit: z.object({ message: z.string() }),
});
type Commit = z.infer<typeof commitSchema>;
const compareSchema = z.object({
  status: z.enum(["identical", "ahead", "behind", "diverged"]),
  total_commits: z.number().int().min(0),
  commits: z.array(commitSchema),
});

/** A merged pull request's title with its number, or the commit's own subject. */
export function changeTitle(message: string): string {
  const lines = message.split("\n").map((line) => line.trim());
  const subject = lines[0] ?? "";
  const merged = /^Merge pull request #(\d+) from /.exec(subject);
  const title = merged ? lines.slice(1).find((line) => line !== "") : undefined;
  return (title ? `${title} (#${merged?.[1]})` : subject).slice(0, 200);
}

/**
 * Newest first, the branch's own steps: each merge or commit made on the
 * branch, never the commits a merge brought with it. `more` when the walk
 * stopped before it reached `base`.
 */
export function changesOf(
  commits: readonly Commit[],
  head: string,
  base: string,
): { changes: string[]; more: boolean } {
  const known = new Map(commits.map((commit) => [commit.sha, commit]));
  const changes: string[] = [];
  let at: string | undefined = head;
  while (at && at !== base) {
    const commit = known.get(at);
    if (!commit || changes.length === CHANGES_SHOWN) return { changes, more: true };
    changes.push(changeTitle(commit.commit.message));
    at = commit.parents[0]?.sha;
  }
  return { changes, more: false };
}

export async function readMain(
  build: RepositoryBuild,
  options: { fetchImpl?: typeof fetch; api?: string } = {},
): Promise<MainRead> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = `${options.api ?? GITHUB_API}/repos/${build.repository}`;
  const page = `https://github.com/${build.repository}/compare/${build.commit}...${FOLLOWED_BRANCH}`;
  const get = async (path: string): Promise<unknown> => {
    const answer = await fetchImpl(`${base}/${path}`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "Infinitary" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (answer.status === 404) return null;
    if (!answer.ok) throw new Error(`The repository answered ${answer.status}.`);
    return answer.json();
  };
  const comparison = async (number: number) => {
    const body = await get(
      `compare/${build.commit}...${FOLLOWED_BRANCH}?per_page=${PAGE}&page=${number}`,
    );
    return body === null ? null : compareSchema.parse(body);
  };

  const first = await comparison(1);
  if (first === null) {
    // The commit or the whole repository is unknown there; only the branch itself tells which.
    const tip = await get(`commits/${FOLLOWED_BRANCH}`);
    if (tip === null) throw new Error("The repository or its branch could not be found.");
    return {
      kind: "apart",
      head: commitSchema.parse(tip).sha,
      page: `https://github.com/${build.repository}/commits/${FOLLOWED_BRANCH}`,
    };
  }
  if (first.status === "identical") return { kind: "same" };
  if (first.status === "behind") return { kind: "apart", head: null, page };
  // The comparison lists commits oldest first, so the newest are on its last pages.
  const last = Math.max(1, Math.ceil(first.total_commits / PAGE));
  const commits = [...first.commits];
  let newest = first.commits;
  for (let number = last; number > 1 && number > last - PAGES_READ; number--) {
    const read = await comparison(number);
    if (read === null) throw new Error("The comparison changed while it was read.");
    if (number === last) newest = read.commits;
    commits.push(...read.commits);
  }
  const head = newest.at(-1)?.sha;
  if (!head) throw new Error("The comparison named no commit.");
  if (first.status === "diverged") return { kind: "apart", head, page };
  return {
    kind: "ahead",
    head,
    behind: first.total_commits,
    ...changesOf(commits, head, build.commit),
    page,
  };
}
