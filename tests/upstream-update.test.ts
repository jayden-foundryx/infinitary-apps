import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRANCH_PREFIX,
  changeReport,
  code,
  githubRepository,
  listEntries,
  offerUpdate,
  parseArguments,
  type Sides,
  takeUpdate,
} from "../scripts/upstream-update.ts";
import { MIGRATIONS } from "../src/core/storage/migrations";
import { loadYamlFile, read } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// Intent: the fork takes the original project's updates as a branch to
// review, and nothing of the original's runs or reaches main on the way
// (docs/upstream-updates.md). Both repositories here are local stand-ins.

const NOW = new Date("2026-01-04T12:00:00Z");
const LIST = "src/core/storage/migrations.ts";

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=Stand-in", "-c", "user.email=stand-in@example.invalid", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function commit(root: string, files: Record<string, string>, words = "a change"): string {
  write(root, files);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", words);
  return git(root, "rev-parse", "HEAD");
}

const migrations = (...entries: string[]) =>
  `export const MIGRATIONS: readonly string[] = [\n${entries.map((entry) => `  ${entry},\n`).join("")}];\n`;

/** An original, the fork's own remote, and a clean clone of the fork to run in. */
function world() {
  const home = scratchDir("infinitary-upstream-update-");
  const [original, fork, clone] = ["original", "fork.git", "clone"].map((name) => join(home, name));
  git(home, "init", "-q", "-b", "trunk", original as string);
  commit(original as string, {
    [LIST]: migrations('"one"', '"two"'),
    "docs/contract.json": '{"protocolVersion":"1.0.0"}',
    "package.json": '{"dependencies":{"left":"1.0.0"}}',
    "src/shared/words.ts": "one\ntwo\nthree\nfour\nfive\nsix\n",
  });
  git(home, "clone", "-q", "--bare", original as string, fork as string);
  git(fork as string, "branch", "-m", "trunk", "main");
  git(home, "clone", "-q", "-b", "main", fork as string, clone as string);
  git(clone as string, "config", "user.name", "Stand-in");
  git(clone as string, "config", "user.email", "stand-in@example.invalid");
  commit(clone as string, { "src/core/mainSession/ours.ts": "ours\n" });
  git(clone as string, "push", "-q", "origin", "main");
  return { original, fork, clone } as { original: string; fork: string; clone: string };
}

function take(
  at: { original: string; clone: string },
  more: { open?: boolean; onto?: string } = {},
) {
  return takeUpdate({
    root: at.clone,
    upstream: at.original,
    onto: more.onto ?? null,
    report: null,
    open: more.open ?? false,
    now: NOW,
    say: () => {},
  });
}

/** What a run may never change: every branch of the two remotes, and the clone's own files. */
const untouched = (at: { original: string; fork: string; clone: string }) => ({
  original: git(at.original, "for-each-ref"),
  fork: git(at.fork, "for-each-ref"),
  main: git(at.clone, "rev-parse", "HEAD", "main"),
  files: git(at.clone, "status", "--porcelain"),
  worktrees: git(at.clone, "worktree", "list").split("\n").length,
});

describe("taking an update", () => {
  it("merges the original's default branch into a dated local branch, and reports it", () => {
    const at = world();
    const sha = commit(at.original, {
      [LIST]: migrations('"one"', '"two"', '"CREATE TABLE three (id TEXT)"'),
      "docs/contract.json": '{"protocolVersion":"1.1.0"}',
      "package.json": '{"dependencies":{"left":"2.0.0"},"scripts":{"postinstall":"node x.js"}}',
      ".github/workflows/ci.yml": "on: push\n",
      "src/core/deploys/recipe.ts": "theirs\n",
    });
    const before = untouched(at);
    const { result, branch, report } = take(at);
    expect(result).toBe("merged");
    expect(branch).toBe(`${BRANCH_PREFIX}2026-01-04-${sha.slice(0, 9)}`);
    expect(untouched(at)).toEqual(before);
    // One merge commit with both sides behind it.
    expect(
      git(at.clone, "rev-list", "--parents", "-n", "1", branch as string)
        .split(" ")
        .slice(1),
    ).toEqual([git(at.clone, "rev-parse", "main"), sha]);
    expect(git(at.clone, "show", `${branch}:src/core/mainSession/ours.ts`)).toBe("ours");
    for (const said of [
      "1 new, numbers 3 to 3",
      '- 3: `"CREATE TABLE three (id TEXT)"`',
      "Last shared `1.0.0`, this fork `1.0.0`, the original `1.1.0`",
      "dependencies: `left` `1.0.0` to `2.0.0`",
      "scripts: `postinstall` added to `node x.js`",
      "- `.github/workflows/ci.yml`",
      "### Deploys (1)",
    ])
      expect(report).toContain(said);
  });

  it("stops at a conflict with a report, and keeps no branch or half-made merge", () => {
    const at = world();
    commit(at.clone, { "src/shared/words.ts": "one\ntwo\nours\nfour\nfive\nsix\n" });
    git(at.clone, "push", "-q", "origin", "main");
    commit(at.original, { "src/shared/words.ts": "one\ntwo\ntheirs\nfour\nfive\nsix\n" });
    git(at.clone, "config", "rerere.enabled", "true");
    const before = { ...untouched(at), branches: git(at.clone, "branch") };
    const { result, branch, report } = take(at, { open: true });
    expect({ result, branch }).toEqual({ result: "conflicts", branch: null });
    expect(report).toContain("- `src/shared/words.ts`: both changed it");
    expect({ ...untouched(at), branches: git(at.clone, "branch") }).toEqual(before);
  });

  it("runs no hook the merged tree brings", () => {
    const at = world();
    git(at.clone, "config", "core.hooksPath", ".hooks");
    const ran = join(at.clone, "..", "ran");
    commit(at.original, { ".hooks/pre-merge-commit": `#!/bin/sh\ntouch '${ran}'\n` });
    for (const hook of ["post-checkout", "post-merge", "pre-commit", "commit-msg"])
      write(at.original, { [`.hooks/${hook}`]: `#!/bin/sh\ntouch '${ran}'\n` });
    execFileSync("chmod", ["-R", "+x", join(at.original, ".hooks")]);
    git(at.original, "add", "-A");
    git(at.original, "commit", "-q", "-m", "hooks");
    expect(take(at).result).toBe("merged");
    expect(existsSync(ran)).toBe(false);
  });

  it("does nothing when the original has nothing new, or its version is already offered", () => {
    const at = world();
    expect(take(at)).toMatchObject({ result: "current", branch: null });
    const sha = commit(at.original, { "src/shared/new.ts": "new\n" });
    git(
      at.clone,
      "push",
      "-q",
      "origin",
      `main:refs/heads/${BRANCH_PREFIX}2025-12-28-${sha.slice(0, 9)}`,
    );
    expect(take(at, { open: true })).toMatchObject({ result: "offered", branch: null });
    expect(git(at.clone, "branch", "--list", `${BRANCH_PREFIX}*`)).toBe("");
  });

  it("refuses uncommitted work, a new file included, before it reads anything", () => {
    const at = world();
    commit(at.original, { "src/shared/new.ts": "new\n" });
    write(at.clone, { "notes.txt": "mine\n" });
    const refs = git(at.clone, "for-each-ref");
    expect(() => take(at)).toThrow(/uncommitted work/);
    expect(git(at.clone, "for-each-ref")).toBe(refs);
    expect(readFileSync(join(at.clone, "notes.txt"), "utf8")).toBe("mine\n");
  });

  it("refuses to run in the original, and to offer from another start than main", () => {
    const at = world();
    expect(() => take({ ...at, original: at.fork })).toThrow(/origin is the original/);
    expect(() => take(at, { open: true, onto: "HEAD" })).toThrow(/only reports/);
  });
});

describe("offering an update", () => {
  /** A `gh` that keeps what it was sent, and a remote named on GitHub that git sends to the stand-in. */
  function offered(at: ReturnType<typeof world>, reply: string) {
    const bin = scratchDir("infinitary-upstream-gh-");
    writeFileSync(
      join(bin, "gh"),
      `#!/bin/sh\necho "$@" > '${bin}/args'\ncat > '${bin}/body'\n${reply}\n`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    git(at.clone, "remote", "set-url", "origin", "https://github.com/someone/fork");
    git(at.clone, "config", `url.${at.fork}.pushInsteadOf`, "https://github.com/someone/fork");
    return bin;
  }
  function withPath<T>(bin: string, run: () => T): T {
    const { PATH, GH_TOKEN } = process.env;
    process.env.PATH = `${bin}:${PATH}`;
    delete process.env.GH_TOKEN;
    try {
      return run();
    } finally {
      process.env.PATH = PATH;
      if (GH_TOKEN !== undefined) process.env.GH_TOKEN = GH_TOKEN;
    }
  }

  it("pushes only the update's branch and opens its pull request on the fork, against main", () => {
    const at = world();
    commit(at.original, { "src/shared/new.ts": "new\n" });
    const main = git(at.fork, "rev-parse", "main");
    const { branch, report } = take(at);
    const bin = offered(at, "echo https://example.invalid/pull/1");
    expect(withPath(bin, () => offerUpdate(at.clone, branch as string, report))).toBe(
      "https://example.invalid/pull/1",
    );
    expect(readFileSync(join(bin, "args"), "utf8")).toMatch(
      /^api repos\/someone\/fork\/pulls --method POST/,
    );
    expect(JSON.parse(readFileSync(join(bin, "body"), "utf8"))).toMatchObject({
      head: branch,
      base: "main",
      body: report,
    });
    expect(git(at.fork, "for-each-ref", "--format=%(refname)").split("\n").toSorted()).toEqual([
      "refs/heads/main",
      `refs/heads/${branch}`,
    ]);
    expect(git(at.fork, "rev-parse", "main")).toBe(main);
  });

  it("names the token's limit when GitHub refuses a workflow change, and opens nothing", () => {
    const at = world();
    commit(at.original, { "src/shared/new.ts": "new\n" });
    const { branch, report } = take(at);
    const bin = offered(at, "echo opened");
    const hook = join(at.fork, "hooks", "pre-receive");
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(
      hook,
      "#!/bin/sh\necho 'refusing to allow a GitHub App to create or update workflow without `workflows` permission' >&2\nexit 1\n",
    );
    chmodSync(hook, 0o755);
    expect(() => withPath(bin, () => offerUpdate(at.clone, branch as string, report))).toThrow(
      /this token may not/,
    );
    expect(existsSync(join(bin, "args"))).toBe(false);
  });

  it("refuses any branch but an update's, and the original as the place", () => {
    const at = world();
    expect(() => offerUpdate(at.clone, "main", "")).toThrow(/not an update's branch/);
    git(
      at.clone,
      "remote",
      "set-url",
      "origin",
      "git@github.com:infinitary-labs/infinitary-apps.git",
    );
    expect(() => offerUpdate(at.clone, `${BRANCH_PREFIX}x`, "")).toThrow(/original project/);
  });
});

describe("the report", () => {
  const sides = (
    more: Partial<Record<"met" | "fork" | "original", string>>,
    added = ["", ""],
  ): Sides => ({
    read: (side, path) => (path === LIST ? (more[side] ?? migrations('"one"', '"two"')) : "{}"),
    forkChanged: [],
    originalChanged: [],
    added: (side) => (side === "fork" ? (added[0] as string) : (added[1] as string)),
  });

  it("counts the real list as the app does", () => {
    expect(listEntries(read(LIST), "MIGRATIONS")).toHaveLength(MIGRATIONS.length);
  });

  it("reads entries past comments, quotes and nested code", () => {
    const list =
      "export const L: readonly X[] = [\n  // a, b\n  `a, ${f(`]`, '}')} b`, /* , */ (db) => add(db, [1, 2]), \"]\",\n];";
    expect(listEntries(list, "L")).toEqual([
      "`a, ${f(`]`, '}')} b`",
      "(db) => add(db, [1, 2])",
      '"]"',
    ]);
    expect(listEntries(list, "Other")).toBeNull();
  });

  it("warns of a released migration that changed, a fork migration in the original's list, and one table made twice", () => {
    expect(changeReport(sides({}))).not.toContain("**");
    expect(changeReport(sides({ original: migrations('"one"', '"changed"') }))).toContain(
      "changed, moved or removed a migration",
    );
    expect(changeReport(sides({ fork: migrations('"one"', '"two"', '"ours"') }))).toContain(
      "is not the original's",
    );
    expect(
      changeReport(
        sides({}, ["+CREATE TABLE deploy_runs (", "+ CREATE TABLE IF NOT EXISTS deploy_runs ("]),
      ),
    ).toContain("Both sides add a table named `deploy_runs`");
    expect(changeReport(sides({ original: "nothing" }))).toContain("could not be read");
  });

  it("quotes the original's text so it mentions nobody and breaks out of nothing", () => {
    expect(code("a`@someone`\n# b")).toBe("`a?@someone??# b`");
    expect(code("x".repeat(500)).length).toBeLessThan(170);
  });
});

it("reads its arguments, and refuses one it does not know", () => {
  expect(parseArguments(["--report", "r.md", "--open-pull-request"])).toMatchObject({
    report: "r.md",
    open: true,
    onto: null,
  });
  for (const args of [["--force"], ["--report"], ["--onto", "--open-pull-request"]])
    expect(() => parseArguments(args)).toThrow(/Usage/);
  expect(githubRepository("git@github.com:Some/Fork.git")).toBe("some/fork");
  expect(githubRepository("/a/local/fork.git")).toBeNull();
});

it("runs on plain Node with no install, and says how a refusal went", () => {
  const ran = spawnSync(process.execPath, ["scripts/upstream-update.ts", "--force"], {
    cwd: join(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  expect({ status: ran.status, said: ran.stderr }).toEqual({
    status: 1,
    said: expect.stringContaining("Usage: node scripts/upstream-update.ts"),
  });
});

describe("the weekly workflow", () => {
  const workflow = loadYamlFile(".github/workflows/upstream-update.yml") as {
    on: Record<string, unknown>;
    permissions: unknown;
    jobs: Record<
      string,
      {
        if: string;
        permissions?: unknown;
        environment?: string;
        needs?: string;
        steps: Record<string, unknown>[];
      }
    >;
  };

  it("starts weekly or on request, never from a pull request or a push", () => {
    expect(Object.keys(workflow.on).toSorted()).toEqual(["schedule", "workflow_dispatch"]);
  });

  it("looks with a token that writes nothing and no secret, on main's own script alone", () => {
    const { look } = workflow.jobs;
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(look?.permissions).toBeUndefined();
    expect(look?.if).toContain("github.ref == 'refs/heads/main'");
    expect(JSON.stringify(look)).not.toMatch(/secrets\.|github\.token/);
  });

  it("may write only once a clean merge is new, and never installs or runs the merged tree", () => {
    const { offer } = workflow.jobs;
    expect(offer).toMatchObject({
      needs: "look",
      if: "needs.look.outputs.result == 'merged'",
      environment: "upstream-update",
      permissions: { contents: "write", "pull-requests": "write" },
    });
    for (const job of Object.values(workflow.jobs))
      for (const step of job.steps) {
        if (String(step.uses ?? "").startsWith("actions/checkout@"))
          expect(step.with).toMatchObject({ "persist-credentials": false });
        expect(String(step.run ?? "")).not.toMatch(/pnpm|npm |npx|git (merge|push)/);
      }
  });
});
