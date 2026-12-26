import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import type { UpdateBuildStep } from "@shared/update";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createRepositoryBuilder } from "./repositoryBuilder";
import { claimSwap, readSwapOutcome, SWAP_SCRIPT, writeSwapRequest } from "./repositorySwap";
import { RepositoryUpdateProblem } from "./repositoryUpdates";

// The build and the swap run as they are: real git, the real folder, the real
// swap script. Only the programs a Mac alone has (codesign, xcode-select,
// open) and the slow tools (node, pnpm, go) are small stand-ins.

// The swap script waits in whole seconds.
vi.setConfig({ testTimeout: 20_000 });

const REPOSITORY = "someone/their-fork";
const PNPM = "11.1.2";
const REQUIREMENT = 'identifier "dev" and certificate leaf = H"abc"';

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    },
  }).trim();

function program(path: string, body: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

/** An app bundle as the swap and the check read one: its build's record and a mark. */
function writeApp(bundle: string, commit: string, repository = REPOSITORY) {
  mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
  writeFileSync(
    join(bundle, "Contents", "Resources", "self-map.json"),
    JSON.stringify({ commit, repository }),
  );
  writeFileSync(join(bundle, "signed-by"), REQUIREMENT);
}
const commitIn = (bundle: string): string =>
  JSON.parse(readFileSync(join(bundle, "Contents", "Resources", "self-map.json"), "utf8")).commit;

function mac() {
  const base = scratchDir("infinitary-repository-builder-");
  const seed = join(base, "seed");
  git(base, "init", "--quiet", "--initial-branch=main", seed);
  writeFileSync(
    join(seed, "package.json"),
    JSON.stringify({ packageManager: `pnpm@${PNPM}`, engines: { node: ">=24" } }),
  );
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "first");
  const from = git(seed, "rev-parse", "HEAD");
  writeFileSync(join(seed, "new.txt"), "new\n");
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "second");
  const to = git(seed, "rev-parse", "HEAD");
  // A branch no update may ever build.
  git(seed, "checkout", "--quiet", "-b", "a-pull-request");
  git(seed, "commit", "--quiet", "--allow-empty", "-m", "not merged");
  git(seed, "checkout", "--quiet", "main");

  const bin = join(base, "bin");
  const calls = join(base, "calls");
  program(join(bin, "node"), "echo v24.3.0");
  program(join(bin, "go"), "exit 0");
  // The pinned pnpm: `install` fills node_modules, `package:mac` writes the app it built.
  program(
    join(bin, "pnpm"),
    `echo "$PWD $*" >> "${calls}"
case "$1" in
  --version) echo ${PNPM} ;;
  # As pnpm does, an install that finds its packages in place skips the setup step.
  install) [ -d node_modules ] || { mkdir node_modules && touch set-up.generated; } ;;
  package:mac)
    [ -f set-up.generated ] || exit 1
    app="dist/mac-universal/Infinitary Dev.app"
    mkdir -p "$app/Contents/Resources"
    printf '{"commit":"%s","repository":"${REPOSITORY}"}' "$(git rev-parse HEAD)" > "$app/Contents/Resources/self-map.json"
    printf '%s' '${REQUIREMENT}' > "$app/signed-by" ;;
esac`,
  );
  // codesign answers whether the app is signed as the asked requirement says.
  program(
    join(base, "mac", "codesign"),
    `for last; do :; done
[ "=$(cat "$last/signed-by")" = "$5" ]`,
  );
  program(join(base, "mac", "xcode-select"), "echo /Library/Developer/CommandLineTools");
  program(join(base, "mac", "open"), `echo "$1" >> "${join(base, "opened")}"`);
  const bundle = join(base, "Applications", "Infinitary Dev.app");
  writeApp(bundle, from);
  const signing = join(base, "signing");
  mkdirSync(signing);
  writeFileSync(join(signing, "designated-requirement.txt"), `${REQUIREMENT}\n`);

  const dir = join(base, "managed");
  const log = join(base, "data", "logs", "app-update.log");
  const quit = vi.fn(async () => {});
  const programs = {
    codesign: join(base, "mac", "codesign"),
    xcodeSelect: join(base, "mac", "xcode-select"),
    open: join(base, "mac", "open"),
    homebrew: [join(base, "homebrew")],
  };
  const systemPath = `${process.env.PATH}`
    .split(":")
    .filter((folder) => !["node", "pnpm", "go"].some((name) => existsSync(join(folder, name))));
  const builder = createRepositoryBuilder({
    bundle,
    inApplications: () => true,
    log,
    quit,
    dir,
    programs,
    signingDir: signing,
    remote: () => seed,
    env: () => ({ ...process.env, PATH: [bin, ...systemPath].join(":") }),
    limits: { quit: 1, start: 1 },
  });
  const build = { repository: REPOSITORY, commit: from };
  const steps: UpdateBuildStep[] = [];
  const prepare = (signal = new AbortController().signal) =>
    builder.prepare(build, { signal, step: (step) => void steps.push(step) });
  return {
    base,
    bin,
    seed,
    dir,
    log,
    bundle,
    from,
    to,
    builder,
    build,
    steps,
    prepare,
    programs,
    quit,
    calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []),
    opened: () => {
      const file = join(base, "opened");
      return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
    },
  };
}

const problemOf = async (run: Promise<unknown>): Promise<string> => {
  const caught = await run.then(
    () => null,
    (error: unknown) => error,
  );
  expect(caught).toBeInstanceOf(RepositoryUpdateProblem);
  return (caught as Error).message;
};

describe("building the next app", () => {
  it("builds main's newest commit in the managed folder and leaves the installed app alone", async () => {
    const rig = mac();
    expect(await rig.prepare()).toBe(rig.to);
    expect(rig.steps).toEqual(["fetch", "install", "build", "check"]);
    const source = join(rig.dir, "source");
    expect(rig.calls()).toEqual([
      `${source} --version`,
      `${source} install --frozen-lockfile --config.confirmModulesPurge=false`,
      `${source} package:mac`,
    ]);
    expect(commitIn(join(source, "dist", "mac-universal", "Infinitary Dev.app"))).toBe(rig.to);
    expect(commitIn(rig.bundle)).toBe(rig.from);
    expect(rig.quit).not.toHaveBeenCalled();
    // The recorded repository is what the build names itself by, and only main was fetched.
    expect(git(source, "for-each-ref", "--format=%(refname)")).toBe("refs/remotes/origin/main");
    expect(readFileSync(rig.log, "utf8")).toContain(`ready: ${rig.to}`);

    // An update let wait after its build is not built again.
    expect(await rig.prepare()).toBe(rig.to);
    expect(rig.calls()).toHaveLength(3);

    // A newer main is: what the last build left is cleared, and the repository is set up again.
    writeFileSync(join(source, "left-over.txt"), "left\n");
    writeFileSync(join(source, "package.json"), "edited\n");
    writeFileSync(join(rig.seed, "newer.txt"), "newer\n");
    git(rig.seed, "add", ".");
    git(rig.seed, "commit", "--quiet", "-m", "third");
    expect(await rig.prepare()).toBe(git(rig.seed, "rev-parse", "main"));
    expect(readdirSync(source).sort()).toEqual(
      [
        ".git",
        "dist",
        "new.txt",
        "newer.txt",
        "node_modules",
        "package.json",
        "set-up.generated",
      ].sort(),
    );
  });

  it("names each missing tool with the command that installs it", async () => {
    const rig = mac();
    program(join(rig.bin, "node"), "echo v22.9.0");
    expect(await problemOf(rig.prepare())).toBe(
      m.updateBuiltNeedsNode({ version: "24", command: "brew install node@24" }),
    );
    // Homebrew's numbered Node.js is off the search path, and found where it is.
    program(join(rig.base, "homebrew", "opt", "node@24", "bin", "node"), "echo v24.3.0");
    program(join(rig.bin, "pnpm"), "echo 9.0.0");
    expect(await problemOf(rig.prepare())).toBe(
      m.updateBuiltNeedsTool({ tool: `pnpm ${PNPM}`, command: `npm install -g pnpm@${PNPM}` }),
    );
    program(rig.programs.xcodeSelect, "exit 2");
    expect(await problemOf(rig.prepare())).toBe(
      m.updateBuiltNeedsTool({
        tool: "Xcode Command Line Tools",
        command: "xcode-select --install",
      }),
    );
    chmodSync(join(rig.bin, "go"), 0o644);
    expect(await problemOf(rig.prepare())).toBe(
      m.updateBuiltNeedsTool({ tool: "Go", command: "brew install go" }),
    );
    chmodSync(join(rig.bin, "pnpm"), 0o644);
    expect(await problemOf(rig.prepare())).toBe(
      m.updateBuiltNeedsTool({ tool: "pnpm", command: "brew install pnpm" }),
    );
  });

  it("says which step failed and where the log is, with the program's own words in it", async () => {
    const rig = mac();
    const failing = (at: string) =>
      program(
        join(rig.bin, "pnpm"),
        `[ "$1" = --version ] && echo ${PNPM} && exit 0
[ "$1" = ${at} ] && echo "why $1 stopped" >&2 && exit 3
exit 0`,
      );
    failing("install");
    expect(await problemOf(rig.prepare())).toBe(m.updateBuiltInstallFailed({ log: rig.log }));
    failing("package:mac");
    expect(await problemOf(rig.prepare())).toBe(m.updateBuiltBuildFailed({ log: rig.log }));
    expect(readFileSync(rig.log, "utf8")).toContain("why package:mac stopped");
    // It answers success and made no app.
    failing("nothing");
    expect(await problemOf(rig.prepare())).toBe(m.updateBuiltCheckFailed({ log: rig.log }));
    execFileSync("rm", ["-rf", rig.seed]);
    expect(await problemOf(rig.prepare())).toBe(m.updateBuiltFetchFailed({ log: rig.log }));
    expect(commitIn(rig.bundle)).toBe(rig.from);
  });

  it("refuses a built app signed by another certificate, and starts from no app that is", async () => {
    const rig = mac();
    const pnpm = readFileSync(join(rig.bin, "pnpm"), "utf8");
    writeFileSync(join(rig.bin, "pnpm"), pnpm.replace('H"abc"', 'H"other"'));
    expect(await problemOf(rig.prepare())).toBe(m.updateBuiltCheckFailed({ log: rig.log }));
    writeFileSync(join(rig.bundle, "signed-by"), "another");
    const before = rig.calls().length;
    expect(await problemOf(rig.prepare())).toBe(m.updateBuiltOtherCertificate());
    expect(rig.calls()).toHaveLength(before);
  });

  it("ends everything the build started at Cancel, and can build again", async () => {
    const rig = mac();
    const pnpm = readFileSync(join(rig.bin, "pnpm"), "utf8");
    const child = join(rig.base, "child");
    program(
      join(rig.bin, "pnpm"),
      `[ "$1" = --version ] && echo ${PNPM} && exit 0
sleep 60 & echo $! > "${child}"; wait`,
    );
    const cancel = new AbortController();
    const run = rig.prepare(cancel.signal);
    run.catch(() => {});
    await vi.waitFor(() => expect(readFileSync(child, "utf8").trim()).not.toBe(""), 10_000);
    // Another app of this person's cannot build in the same folder meanwhile.
    writeFileSync(join(rig.dir, "lock"), String(process.ppid));
    expect(await problemOf(rig.prepare())).toBe(m.updateBuiltBusy());
    cancel.abort();
    await expect(run).rejects.toThrow("Cancelled.");
    const pid = Number(readFileSync(child, "utf8"));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 10_000);
    // A lock whose app is gone holds nothing.
    writeFileSync(join(rig.dir, "lock"), String(pid));
    writeFileSync(join(rig.bin, "pnpm"), pnpm);
    expect(await rig.prepare()).toBe(rig.to);
  });
});

describe("swapping the app", () => {
  /** Runs the script as the app does, for an app that ends once `quits` is called. */
  async function swap(
    options: { newApp?: boolean; opens?: (rig: ReturnType<typeof mac>) => string } = {},
  ) {
    const rig = mac();
    mkdirSync(rig.dir, { recursive: true });
    const made = join(rig.dir, "source", "dist", "Infinitary Dev.app");
    if (options.newApp !== false) writeApp(made, rig.to);
    if (options.opens) program(rig.programs.open, options.opens(rig));
    await writeSwapRequest(rig.dir, { from: rig.from, to: rig.to });
    const running = spawn("sleep", ["60"]);
    const script = join(rig.dir, "swap.sh");
    writeFileSync(script, SWAP_SCRIPT);
    const ended = (quitLimit = 30) =>
      new Promise<number | null>((resolve) => {
        const helper = spawn("/bin/sh", [
          script,
          String(running.pid),
          rig.bundle,
          made,
          rig.dir,
          rig.from,
          rig.to,
          rig.programs.open,
          String(quitLimit),
          "2",
        ]);
        helper.once("exit", resolve);
      });
    return { rig, made, running, ended, previous: join(rig.dir, "previous") };
  }

  it("puts the new app in once the old one has quit, and keeps the old one", async () => {
    // The new app claims the swap as its main process does.
    const { rig, running, ended, previous } = await swap({
      opens: ({ base, dir }) => `echo "$1" >> "${base}/opened"; mkdir "${dir}/claim"`,
    });
    const done = ended();
    // Nothing moves while the old app runs.
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(commitIn(rig.bundle)).toBe(rig.from);
    running.kill();
    expect(await done).toBe(0);
    expect(commitIn(rig.bundle)).toBe(rig.to);
    expect(commitIn(previous)).toBe(rig.from);
    expect(rig.opened()).toEqual([rig.bundle]);
    expect(readdirSync(dirname(rig.bundle))).toEqual(["Infinitary Dev.app"]);
    expect(await rig.builder.lastProblem({ repository: REPOSITORY, commit: rig.to })).toBeNull();
  });

  it("puts the old app back and opens it when the new one does not start, and says so", async () => {
    const { rig, running, ended } = await swap();
    running.kill();
    expect(await ended()).toBe(1);
    expect(commitIn(rig.bundle)).toBe(rig.from);
    expect(rig.opened()).toEqual([rig.bundle, rig.bundle]);
    expect(readdirSync(dirname(rig.bundle))).toEqual(["Infinitary Dev.app"]);
    expect(await readSwapOutcome(rig.dir, rig.from)).toMatchObject({ stopped: "start" });
    expect(await rig.builder.lastProblem(rig.build)).toBe(
      m.updateBuiltWentBack({
        to: rig.to.slice(0, 7),
        from: rig.from.slice(0, 7),
        log: rig.log,
      }),
    );
  });

  it("keeps and opens the old app when the new one cannot be moved in", async () => {
    const { rig, running, ended } = await swap({ newApp: false });
    running.kill();
    expect(await ended()).toBe(1);
    expect(commitIn(rig.bundle)).toBe(rig.from);
    expect(rig.opened()).toEqual([rig.bundle]);
    expect(await rig.builder.lastProblem(rig.build)).toBe(m.updateBuiltNotMoved({ log: rig.log }));
  });

  it("changes nothing when the old app does not quit", async () => {
    const { rig, running, ended } = await swap();
    expect(await ended(1)).toBe(1);
    running.kill();
    expect(commitIn(rig.bundle)).toBe(rig.from);
    expect(rig.opened()).toEqual([]);
    expect(await readSwapOutcome(rig.dir, rig.from)).toMatchObject({ stopped: "quit" });
  });

  it("answers a problem while this app still runs, whether it would not quit or could not close in time", async () => {
    const rig = mac();
    await rig.prepare();
    rig.quit.mockRejectedValueOnce(new Error("busy"));
    await expect(rig.builder.swap(rig.build, rig.to)).rejects.toThrow("busy");
    expect(await problemOf(rig.builder.swap(rig.build, rig.to))).toBe(
      m.updateBuiltNotClosed({ to: rig.to.slice(0, 7), log: rig.log }),
    );
    expect(commitIn(rig.bundle)).toBe(rig.from);
  });

  it("is claimed only by the app it waits for", async () => {
    const rig = mac();
    mkdirSync(rig.dir, { recursive: true });
    const resources = join(rig.bundle, "Contents", "Resources");
    await claimSwap(rig.dir, resources);
    await writeSwapRequest(rig.dir, { from: rig.from, to: rig.to });
    // The old app opened again by hand is not the new one starting.
    await claimSwap(rig.dir, resources);
    expect(existsSync(join(rig.dir, "claim"))).toBe(false);
    writeApp(rig.bundle, rig.to);
    await claimSwap(rig.dir, resources);
    expect(existsSync(join(rig.dir, "claim"))).toBe(true);
  });
});
