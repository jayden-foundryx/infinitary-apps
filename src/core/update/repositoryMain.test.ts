import { describe, expect, it } from "vitest";
import { CHANGES_SHOWN, changeTitle, readMain } from "./repositoryMain";

const sha = (n: number) => n.toString(16).padStart(40, "0");
const BUILD = { repository: "someone/their-fork", commit: sha(0) };
type Commit = { sha: string; parents: { sha: string }[]; commit: { message: string } };
const commit = (n: number, message: string, ...parents: number[]): Commit => ({
  sha: sha(n),
  parents: parents.map((parent) => ({ sha: sha(parent) })),
  commit: { message },
});

/** GitHub's comparison, paged as it pages it: `commits` oldest first. */
function github(status: string, commits: Commit[], tip?: Commit) {
  const asked: string[] = [];
  const fetchImpl = (async (input: string) => {
    const url = new URL(input);
    asked.push(`${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/commits/main"))
      return tip ? Response.json(tip) : new Response("", { status: 404 });
    if (status === "unknown") return new Response("", { status: 404 });
    if (status === "limited") return new Response("", { status: 403 });
    const page = Number(url.searchParams.get("page"));
    return Response.json({
      status,
      total_commits: commits.length,
      commits: commits.slice((page - 1) * 100, page * 100),
    });
  }) as unknown as typeof fetch;
  return { asked, read: () => readMain(BUILD, { fetchImpl }) };
}

describe("what main has that a build lacks", () => {
  it("names each merged pull request and each commit made on main, not the commits a merge brought", async () => {
    const { asked, read } = github("ahead", [
      commit(1, "wip on a branch", 0),
      commit(2, "Merge pull request #4 from someone/a-branch\n\nA clearer sidebar", 0, 1),
      commit(3, "fix(update): follow the fork (#5)\n\nWhy it matters.", 2),
    ]);
    expect(await read()).toEqual({
      kind: "ahead",
      head: sha(3),
      behind: 3,
      changes: ["fix(update): follow the fork (#5)", "A clearer sidebar (#4)"],
      more: false,
      page: `https://github.com/someone/their-fork/compare/${sha(0)}...main`,
    });
    expect(asked).toEqual([
      `/repos/someone/their-fork/compare/${sha(0)}...main?per_page=100&page=1`,
    ]);
  });

  it("finds the newest commit past the first pages and says there are earlier changes", async () => {
    const commits = Array.from({ length: 730 }, (_, index) =>
      commit(index + 1, `change ${index + 1}`, index),
    );
    const { asked, read } = github("ahead", commits);
    const found = await read();
    expect(found).toMatchObject({ kind: "ahead", head: sha(730), behind: 730, more: true });
    if (found.kind !== "ahead") throw new Error("not ahead");
    expect(found.changes).toHaveLength(CHANGES_SHOWN);
    expect(found.changes[0]).toBe("change 730");
    expect(asked.map((url) => Number(new URLSearchParams(url.split("?")[1]).get("page")))).toEqual([
      1, 8, 7, 6,
    ]);
  });

  it("says plainly when main has nothing new, or not this commit", async () => {
    expect(await github("identical", []).read()).toEqual({ kind: "same" });
    expect(await github("behind", []).read()).toMatchObject({ kind: "apart", head: null });
    expect(await github("diverged", [commit(9, "newer", 8)]).read()).toMatchObject({
      kind: "apart",
      head: sha(9),
    });
    // A commit GitHub no longer has: main itself is asked, and nothing is counted.
    expect(await github("unknown", [], commit(9, "newer", 8)).read()).toEqual({
      kind: "apart",
      head: sha(9),
      page: "https://github.com/someone/their-fork/commits/main",
    });
  });

  it("fails rather than answers when the repository cannot be read", async () => {
    await expect(github("unknown", []).read()).rejects.toThrow("could not be found");
    await expect(github("limited", []).read()).rejects.toThrow("403");
  });

  it("falls back to a merge's own subject when it has no title", () => {
    expect(changeTitle("Merge pull request #7 from someone/x")).toBe(
      "Merge pull request #7 from someone/x",
    );
    expect(changeTitle("Merge branch 'main'\n\nConflicts")).toBe("Merge branch 'main'");
  });
});
