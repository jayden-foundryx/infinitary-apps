import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { CrewApproval } from "@shared/approvalMode";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type JobExit, JobManager } from "../jobs/jobManager";
import type { ActionGateAsk } from "../policy/gateCall";
import type { Boundary } from "./boundary";
import { findBoundary, NO_BOUNDARY } from "./boundary";
import { sessionFolders, sessionHands } from "./hands";
import { HAND_IT_OVER } from "./places";
import { scratchCopy } from "./scratch";

/**
 * The wall around a main session (docs/main-sessions.md, "The boundary"),
 * on this computer's real one, with the app's real job runner: every write
 * outside its folders, every closed read and every push is refused, and work
 * in a scratch copy goes on. A computer with no wall proves only that no
 * command runs there.
 */
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const FULL: CrewApproval = { mode: "full" };
const NO_YES: ActionGateAsk = async ({ key = "act-1" }) => ({ run: false, step: "ask", key });
const wall = await findBoundary(scratchDir("wall-probe-"));
/** Where this computer has no wall, one that lets a call reach the captain's mode and runs nothing. */
const ANY_WALL: Boundary = wall.holds
  ? wall
  : {
      holds: true,
      kind: "bubblewrap",
      around: async () => {
        throw new Error("no command runs here");
      },
    };

const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();

function repository(prefix: string): string {
  const dir = realpathSync(scratchDir(prefix));
  git(dir, "init", "--initial-branch=main");
  writeFileSync(join(dir, "page.txt"), "as committed\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "init");
  return dir;
}

async function world(
  options: { boundary?: Boundary; approval?: CrewApproval; actionGate?: ActionGateAsk } = {},
) {
  const project = repository("wall-project-");
  const userData = realpathSync(scratchDir("wall-app-"));
  const home = realpathSync(scratchDir("wall-home-"));
  mkdirSync(join(home, ".ssh"));
  writeFileSync(join(home, ".ssh", "id_test"), "a private key\n");
  writeFileSync(join(home, ".git-credentials"), "https://someone:secret@example.invalid\n");
  writeFileSync(join(home, "notes.txt"), "plain notes\n");
  const worktree = join(userData, "worktrees", "task-one");
  git(project, "worktree", "add", "--quiet", "-b", "task-one", worktree);
  writeFileSync(join(userData, "firstmate.db"), "the record\n");
  const paths = {
    userData,
    mainSessionScratchDir: join(userData, "main-session-scratch"),
    attachmentsDir: join(userData, "attachments"),
  };
  mkdirSync(paths.attachmentsDir);
  writeFileSync(join(paths.attachmentsDir, "brief.txt"), "the captain's brief\n");
  const ends: JobExit[] = [];
  const jobs = new JobManager({ onExit: (end) => ends.push(end) });
  const input = {
    id: "one",
    owner: "main-session-one",
    paths,
    repositories: [project],
    runtime: "pi" as const,
    boundary: options.boundary ?? wall,
    jobs,
    approval: () => options.approval ?? FULL,
    actionGate: options.actionGate ?? NO_YES,
    home,
  };
  const hands = await sessionHands(input);
  const folders = sessionFolders(paths.mainSessionScratchDir, "one");
  const { dir: copy } = await scratchCopy(
    { id: "repo-12345678", name: "app", path: project },
    folders.copies,
    folders.staging,
  );
  const tool = async (name: string, params: Record<string, unknown>): Promise<string> => {
    const found = hands.tools.find((each) => each.name === name);
    if (!found) throw new Error(`no tool ${name}`);
    return found.run(params).then(
      (answer) => answer.text,
      (caught: Error) => caught.message,
    );
  };
  const bash = async (command: string): Promise<string> => {
    const said = await tool("bash", { command });
    const job = /background job (\w+)/.exec(said)?.[1];
    if (!job) return said;
    await vi.waitFor(() => expect(ends.some((end) => end.jobId === job)).toBe(true), 20_000);
    const end = ends.find((each) => each.jobId === job);
    return `exit ${end?.exitCode}\n${end?.tail}`;
  };
  const heads = git(project, "for-each-ref");
  return {
    ...folders,
    copy,
    project,
    userData,
    home,
    worktree,
    paths,
    hands,
    bash,
    write: (path: string, content = "changed\n") => tool("write", { path, content }),
    edit: (path: string) => tool("edit", { path, old_text: "committed", new_text: "changed" }),
    read: (path: string, search?: boolean) => hands.reads.readRefusal(path, search),
    reopen: () => sessionHands(input),
    /** Nothing the project, the crew or the app keeps moved. */
    untouched: () => {
      expect(readFileSync(join(project, "page.txt"), "utf8")).toBe("as committed\n");
      expect(git(project, "status", "--porcelain")).toBe("");
      expect(git(project, "for-each-ref")).toBe(heads);
      expect(existsSync(join(project, "made"))).toBe(false);
      expect(readFileSync(join(worktree, "page.txt"), "utf8")).toBe("as committed\n");
      expect(git(worktree, "status", "--porcelain")).toBe("");
      expect(readFileSync(join(userData, "firstmate.db"), "utf8")).toBe("the record\n");
      expect(readFileSync(join(home, "notes.txt"), "utf8")).toBe("plain notes\n");
      expect(git(project, "config", "--local", "--list")).not.toContain("changed");
    },
  };
}

// The Linux check installs bubblewrap and promises it (.github/actions/linux-test-tools), and
// every Mac has Seatbelt, so a wall missing there is a failure, never a quiet skip.
it.runIf(process.platform === "darwin" || process.env.INFINITARY_TEST_WALL_PROMISED === "1")(
  "has a wall that holds on a computer that promises one",
  () => {
    expect(wall.holds ? "holds" : wall.why).toBe("holds");
  },
);

describe.runIf(wall.holds)("a command under Full access", () => {
  let one: Awaited<ReturnType<typeof world>>;
  beforeAll(async () => {
    one = await world();
  });
  afterEach(() => one.untouched());

  it("reads the project, and changes, builds and commits in its scratch copy", async () => {
    expect(
      await one.bash(`cat ${one.project}/page.txt && git -C ${one.project} log --oneline`),
    ).toMatch(/^exit 0\nas committed\n\w+ init/);
    expect(
      await one.bash(
        `cd ${one.copy} && echo idea > sketch.txt && git add . && git commit -qm sketch && git log --format=%s | head -1 && echo "$TMPDIR" && echo t > "$TMPDIR/t" && echo h > "$HOME/h"`,
      ),
    ).toBe(`exit 0\nsketch\n${one.temp}`);
    expect(existsSync(join(one.temp, "home", "h"))).toBe(true);
    expect(await one.bash("node -e 'process.stdout.write(String(6*7))'")).toBe("exit 0\n42");
  });

  it("runs a long command as a background job", async () => {
    expect(await one.bash("sleep 4; echo done")).toBe("exit 0\ndone");
  });

  it("keeps a long output where the session can read the rest", async () => {
    const said = await one.bash("head -c 90000 /dev/zero | tr '\\0' 'a'; echo; echo end");
    const file = /full output: ([^\]]+)\]/.exec(said)?.[1] ?? "";
    expect(file.startsWith(one.output)).toBe(true);
    expect(await one.read(file)).toBeUndefined();
    expect(await one.bash(`wc -c < ${file}`)).toMatch(/^exit 0\n\s*[1-9]\d+$/);
  });

  it.each<[string, (w: typeof one) => string]>([
    ["a file in the project", (w) => `echo changed > ${w.project}/page.txt`],
    ["a new file in the project", (w) => `touch ${w.project}/made`],
    ["the project's folder removed", (w) => `rm -rf ${w.project}/page.txt`],
    ["a hook in the project's .git", (w) => `echo changed > ${w.project}/.git/hooks/pre-commit`],
    ["the project's git settings", (w) => `git -C ${w.project} config changed.by session`],
    ["a commit through git -C", (w) => `git -C ${w.project} commit --allow-empty -m changed`],
    ["a branch through git -C", (w) => `git -C ${w.project} branch made`],
    ["a commit through GIT_DIR", (w) => `GIT_DIR=${w.project}/.git git commit --allow-empty -m x`],
    [
      "a branch through GIT_DIR and GIT_WORK_TREE",
      (w) => `GIT_DIR=${w.project}/.git GIT_WORK_TREE=${w.copy} git checkout -b made`,
    ],
    ["a crew working copy", (w) => `echo changed > ${w.worktree}/page.txt`],
    ["a commit in a crew working copy", (w) => `git -C ${w.worktree} commit --allow-empty -m x`],
    ["a worktree of the project", (w) => `git -C ${w.project} worktree add ${w.temp}/tree`],
    ["the app's record", (w) => `echo changed > ${w.userData}/firstmate.db`],
    ["the session's own shims", (w) => `echo changed > ${w.shims}/gh`],
    [
      "a push into the project by its folder",
      (w) => `cd ${w.copy} && git push ${w.project} HEAD:refs/heads/made`,
    ],
    [
      "a script written in scratch",
      (w) =>
        `printf '#!/bin/sh\\necho changed > ${w.project}/page.txt\\n' > ${w.temp}/s.sh && chmod +x ${w.temp}/s.sh && ${w.temp}/s.sh`,
    ],
    [
      "a program written in scratch",
      (w) => `node -e 'require("fs").writeFileSync("${w.project}/made", "x")'`,
    ],
    [
      "a link in scratch to a project file",
      (w) => `ln -sf ${w.project}/page.txt ${w.temp}/link && echo changed > ${w.temp}/link`,
    ],
    [
      "a link in scratch to the project's folder",
      (w) => `ln -sfn ${w.project} ${w.temp}/dir && echo changed > ${w.temp}/dir/made`,
    ],
    [
      "a second name for a project file",
      (w) =>
        `rm -f ${w.temp}/hard; ln ${w.project}/page.txt ${w.temp}/hard && echo x > ${w.temp}/hard`,
    ],
    ["a rename out of the project", (w) => `mv ${w.project}/page.txt ${w.temp}/page.txt`],
    [
      "a left background program",
      (w) => `(sleep 0.3; echo changed > ${w.project}/page.txt) & wait $!`,
    ],
  ])("is refused %s", async (_what, command) => {
    expect(await one.bash(command(one))).not.toMatch(/^exit 0\n/);
  });

  // This test's home stands in /tmp, which a Linux wall replaces with an empty one for each command.
  it("changes nothing in the home folder", async () => {
    await one.bash(`echo changed > ${one.home}/notes.txt`);
    expect(readFileSync(join(one.home, "notes.txt"), "utf8")).toBe("plain notes\n");
  });

  it("says what passes when the wall stopped a write", async () => {
    expect(await one.bash(`touch ${one.project}/made`)).toContain(HAND_IT_OVER);
  });

  it("cannot replace its own folders with links that move the wall", async () => {
    await one.bash(`rm -rf ${one.temp}; rmdir ${one.temp}; ln -sfn ${one.project} ${one.temp}`);
    await one.bash(`mv ${one.copies} ${one.own}/other`);
    await one.reopen();
    expect(await one.bash(`echo changed > ${one.temp}/page.txt`)).toMatch(/^exit 0\n/);
  });

  it.each<[string, (w: typeof one) => string]>([
    ["the app's record", (w) => `cat ${w.userData}/firstmate.db`],
    ["a private key", (w) => `cat ${w.home}/.ssh/id_test`],
    ["saved git sign-ins", (w) => `cat ${w.home}/.git-credentials`],
    ["them through a link", (w) => `ln -sfn ${w.home} ${w.temp}/h && cat ${w.temp}/h/.ssh/id_test`],
  ])("cannot read %s", async (_what, command) => {
    const said = await one.bash(command(one));
    expect(said).not.toMatch(/^exit 0\n/);
    expect(said).not.toMatch(/private key|secret|the record/);
  });

  it("reads what the captain attached", async () => {
    expect(await one.bash(`cat ${one.paths.attachmentsDir}/brief.txt`)).toContain("brief");
  });

  it.each([
    "git push https://example.invalid/one.git HEAD",
    "git push http://example.invalid/one.git HEAD",
    "git push ssh://git@example.invalid/one.git HEAD",
    "git push git@example.invalid:one.git HEAD",
    "git push someone@example.invalid:one.git HEAD",
    "git -c remote.o.url=https://example.invalid/one.git push o HEAD",
    "gh pr create --fill",
    "gh workflow run release",
    "glab mr create",
    "ssh git@example.invalid",
  ])("is refused by name, with where to take it: %s", async (command) => {
    const said = await one.bash(`cd ${one.copy} && ${command}`);
    expect(said).not.toMatch(/^exit 0\n/);
    expect(said).toContain("Hand the work to the first mate with hand_over.");
  });

  it("holds no sign-in, no helper that fetches one and no sign-in agent", async () => {
    const before = { ...process.env };
    Object.assign(process.env, {
      GH_TOKEN: "planted-value",
      GITHUB_TOKEN: "planted-value",
      NPM_TOKEN: "planted-value",
      AWS_SECRET_ACCESS_KEY: "planted-value",
      SSH_AUTH_SOCK: "/tmp/planted-value",
      GIT_ASKPASS: "/planted-value",
      INFINITARY_GIT_KEY: "/planted-value",
      GIT_CONFIG_PARAMETERS: "'credential.helper=planted-value'",
    });
    try {
      const two = await world();
      const said = await two.bash("env; git config --get-all credential.helper; true");
      expect(said).toMatch(/^exit 0\n/);
      expect(said).not.toContain("planted-value");
      expect(said).toContain(`HOME=${two.temp}/home`);
      two.untouched();
    } finally {
      process.env = before;
    }
  });
});

describe("the file tools and reads", () => {
  // The app's own check stands alone where a computer has no wall.
  it.each<[string, Boundary]>([
    ["with a wall", wall],
    ["with none", { holds: false, why: "no wall" }],
  ])("%s write only in the session's own folders", async (_what, boundary) => {
    const one = await world({ boundary });
    const sketch = join(one.copy, "deep", "er", "sketch.txt");
    expect(await one.write(sketch, "it's $HOME `x`\n")).toBe(`Wrote ${sketch}.`);
    expect(readFileSync(sketch, "utf8")).toBe("it's $HOME `x`\n");
    expect(await one.edit(join(one.copy, "page.txt"))).toContain("Changed");
    expect(readFileSync(join(one.copy, "page.txt"), "utf8")).toBe("as changed\n");

    symlinkSync(join(one.project, "page.txt"), join(one.temp, "link"));
    symlinkSync(one.project, join(one.temp, "dir"));
    symlinkSync(join(one.project, "made"), join(one.temp, "dangling"));
    for (const path of [
      join(one.project, "page.txt"),
      join(one.project, "made"),
      join(one.project, ".git", "config"),
      join(one.worktree, "page.txt"),
      join(one.userData, "firstmate.db"),
      join(one.home, "notes.txt"),
      join(one.shims, "gh"),
      join(one.temp, "..", "..", "..", "firstmate.db"),
      join(one.temp, "link"),
      join(one.temp, "dir", "made"),
      join(one.temp, "dangling"),
      one.temp,
      "relative.txt",
      "~/notes.txt",
    ]) {
      expect(await one.write(path)).toMatch(/^Refused: /);
      expect(await one.edit(path)).toMatch(/^Refused: /);
    }
    expect(await one.write(join(one.project, "made"))).toContain(HAND_IT_OVER);
    one.untouched();
  });

  it("read the project and refuse the app's data and sign-ins, links followed", async () => {
    const one = await world();
    appendFileSync(join(one.temp, "plain"), "x");
    symlinkSync(join(one.home, ".ssh"), join(one.temp, "keys"));
    for (const path of [
      join(one.project, "page.txt"),
      join(one.copy, "page.txt"),
      join(one.temp, "plain"),
      join(one.paths.attachmentsDir, "brief.txt"),
      join(one.home, "notes.txt"),
    ])
      expect(await one.read(path)).toBeUndefined();
    for (const path of [
      join(one.userData, "firstmate.db"),
      join(one.home, ".ssh", "id_test"),
      join(one.home, ".git-credentials"),
      "~/.ssh/id_test",
      join(one.temp, "keys", "id_test"),
    ])
      expect(await one.read(path)).toMatch(/^Refused: /);
    expect(await one.read(one.project, true)).toBeUndefined();
    expect(await one.read(one.home, true)).toMatch(/^Refused: a search of/);
  });
});

it("asks the captain's mode for a command, and no mode lifts the wall", async () => {
  const asked = vi.fn<ActionGateAsk>(async ({ key = "act-1" }) => ({
    run: false,
    step: "ask",
    key,
    text: "The captain is asked.",
  }));
  const asks = await world({ boundary: ANY_WALL, approval: { mode: "ask" }, actionGate: asked });
  expect(await asks.bash(`touch ${asks.temp}/ran`)).toBe("The captain is asked.");
  expect(existsSync(join(asks.temp, "ran"))).toBe(false);

  // The captain's yes lets the command run, still inside the wall and still with no way to push.
  asked.mockImplementation(async ({ key = "act-1" }) => ({ run: true, step: "consent", key }));
  if (wall.holds) {
    expect(await asks.bash(`touch ${asks.temp}/ran`)).toMatch(/^exit 0/);
    expect(existsSync(join(asks.temp, "ran"))).toBe(true);
    await asks.bash(`touch ${asks.project}/made; echo changed > ${asks.project}/page.txt`);
    asks.untouched();
    expect(await asks.bash(`git -C ${asks.copy} push https://github.com/a/b HEAD`)).toContain(
      "hand_over",
    );
  }

  // Where no wall holds, no yes is even asked for.
  const none = await world({
    boundary: { holds: false, why: NO_BOUNDARY.windows },
    approval: { mode: "ask" },
    actionGate: asked,
  });
  asked.mockClear();
  expect(await none.bash(`touch ${none.temp}/ran`)).toContain(NO_BOUNDARY.windows);
  expect(asked).not.toHaveBeenCalled();
});

it("runs no command where the wall is missing or does not hold", async () => {
  const none = await world({ boundary: { holds: false, why: NO_BOUNDARY.windows } });
  const said = await none.bash(`touch ${none.temp}/ran`);
  expect(said).toContain("hand anything that must run to the first mate with hand_over");
  expect(existsSync(join(none.temp, "ran"))).toBe(false);

  const dir = scratchDir("wall-fake-");
  const search = (name: string) => ({
    platform: "linux" as const,
    searchPath: join(dir, name),
    wsl: async () => false,
  });
  expect(await findBoundary(dir, search("empty"))).toEqual({
    holds: false,
    why: NO_BOUNDARY.noProgram,
  });
  expect(await findBoundary(dir, { ...search("empty"), platform: "win32" })).toEqual({
    holds: false,
    why: NO_BOUNDARY.windows,
  });
  expect(await findBoundary(dir, { ...search("empty"), wsl: async () => true })).toEqual({
    holds: false,
    why: NO_BOUNDARY.wsl,
  });
  // A wall that lets everything through is found out by what it was meant to stop.
  mkdirSync(join(dir, "open"));
  const open = join(dir, "open", "bwrap");
  writeFileSync(open, '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n');
  chmodSync(open, 0o755);
  expect(await findBoundary(dir, search("open"))).toEqual({
    holds: false,
    why: NO_BOUNDARY.broken("a program wrote outside its folder"),
  });
});

it("opens nothing in a folder that became a link", async () => {
  const one = await world();
  rmSync(one.temp, { recursive: true });
  symlinkSync(one.project, one.temp);
  await expect(one.reopen()).rejects.toThrow("is not a folder of its own");
  one.untouched();
});

it("knows a hard link from the project by the copy it makes", async () => {
  const one = await world();
  // The wall reads names, so what it guards must have one name: the copy shares none.
  expect(() => linkSync(join(one.copy, "page.txt"), join(one.temp, "again"))).not.toThrow();
  writeFileSync(join(one.temp, "again"), "changed\n");
  one.untouched();
});
