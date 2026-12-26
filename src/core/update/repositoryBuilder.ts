import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, appendFile, mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { settingFrom } from "@shared/envSettings";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { UpdateBuildStep } from "@shared/update";
import { z } from "zod";
import { hostEnv } from "../hostEnv";
import { isExecutable } from "../userBin";
import { FOLLOWED_BRANCH, type RepositoryBuild, readBuildRecord } from "./repositoryBuild";
import {
  clearSwap,
  readSwapOutcome,
  SWAP_LIMITS,
  SWAP_SCRIPT,
  writeSwapRequest,
} from "./repositorySwap";
import { type RepositoryUpdateDriver, RepositoryUpdateProblem } from "./repositoryUpdates";

/**
 * Builds the next version of an app that was built from a repository on this
 * Mac, and swaps it in (docs/alpha.md, "Updates built on this Mac"). All of
 * it happens in one folder the app manages, never in a checkout of the
 * person's: main's newest commit is fetched over https from the recorded
 * repository, its packages are installed from its lockfile, and the
 * repository's own `pnpm package:mac` builds and signs the app with this
 * Mac's own certificate (docs/local-code-signing.md).
 *
 * The programs only a Mac has are named in `MacPrograms`, so a test stands
 * in each one and runs everything else as it is.
 */

export type MacPrograms = {
  codesign: string;
  xcodeSelect: string;
  open: string;
  /** Where Homebrew installs, on Apple silicon and on Intel. */
  homebrew: readonly string[];
};
const MAC_PROGRAMS: MacPrograms = {
  codesign: "/usr/bin/codesign",
  xcodeSelect: "/usr/bin/xcode-select",
  open: "/usr/bin/open",
  homebrew: ["/opt/homebrew", "/usr/local"],
};

export type RepositoryBuilderOptions = {
  /** The app this process runs from: `/Applications/Infinitary Dev.app`. */
  bundle: string;
  /** Whether that is a copy macOS runs from Applications, not a disk image or a translocated one. */
  inApplications: () => boolean;
  /** Where the whole build is written, for the person to read when a step stops. */
  log: string;
  /** Ends this app's work and quits it for the swap; rejects when it cannot. */
  quit: () => Promise<void>;
  /** The managed folder; `managedFolder()` by default. */
  dir?: string;
  programs?: Partial<MacPrograms>;
  /** Where this Mac's signing certificate's requirement is kept (docs/local-code-signing.md). */
  signingDir?: string;
  /** Where a repository is fetched from; GitHub over https. A test names a local one. */
  remote?: (repository: string) => string;
  env?: () => NodeJS.ProcessEnv;
  limits?: typeof SWAP_LIMITS;
};

/** Beside the signing certificate, outside any checkout and any data folder, and with no space in its path. */
export const managedFolder = (): string => join(homedir(), ".infinitary", "app-update");

// i18n-exempt: the packaged app's file name
const APP_IN_SOURCE = join("dist", "mac-universal", "Infinitary Dev.app");
// i18n-exempt: the folder an app bundle keeps its files in
const RESOURCES = join("Contents", "Resources");
/** What the app's own scripts need, when the repository's `engines` says less or nothing. */
const NODE_FLOOR = 24;
const MINUTE = 60_000;
/** How long a step may run before it is ended as stuck. */
const LIMITS = { fetch: 20 * MINUTE, install: 45 * MINUTE, build: 90 * MINUTE, check: 10 * MINUTE };

const manifestSchema = z.object({
  packageManager: z.string().regex(/^pnpm@\d+\.\d+\.\d+/),
  engines: z.object({ node: z.string() }).partial().optional(),
});

/** What the repository asks of the tools that build it. */
async function toolsAsked(source: string): Promise<{ pnpm: string; node: number }> {
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(join(source, "package.json"), "utf8")),
  );
  const pnpm = /^pnpm@(\d+\.\d+\.\d+)/.exec(manifest.packageManager)?.[1] ?? "";
  const node = Number(/(\d+)/.exec(manifest.engines?.node ?? "")?.[1] ?? 0);
  return { pnpm, node: Math.max(node, NODE_FLOOR) };
}

const execute = promisify(execFile);

export function createRepositoryBuilder(options: RepositoryBuilderOptions): RepositoryUpdateDriver {
  const { bundle } = options;
  const dir = options.dir ?? managedFolder();
  const programs = { ...MAC_PROGRAMS, ...options.programs };
  const env = options.env ?? (() => hostEnv());
  const remote = options.remote ?? ((repository) => `https://github.com/${repository}.git`);
  const source = join(dir, "source");
  const made = join(source, APP_IN_SOURCE);
  const lock = join(dir, "lock");
  const logShown = options.log.replace(`${homedir()}/`, "~/");
  const problem = (words: string) => new RepositoryUpdateProblem(words);

  /** Adds a line to the log; a log that cannot be written stops no update. */
  const note = (text: string) =>
    appendFile(options.log, `${text}\n`, { mode: 0o600 }).catch(() => {});

  /**
   * One program, its output in the log. It leads a process group of its own,
   * so Cancel, its limit and this app's own exit end everything it started.
   */
  async function run(
    program: string,
    args: string[],
    given: { env: NodeJS.ProcessEnv; signal: AbortSignal; limit: number; cwd?: string },
  ): Promise<void> {
    await note(`\n$ ${[program, ...args].join(" ")}`);
    const out = await open(options.log, "a", 0o600);
    const ended = new Promise<void>((resolve, reject) => {
      if (given.signal.aborted) return reject(new Error("Cancelled."));
      const child = spawn(program, args, {
        cwd: given.cwd ?? dir,
        env: given.env,
        detached: true,
        stdio: ["ignore", out.fd, out.fd],
      });
      const end = (signal: NodeJS.Signals) => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, signal);
        } catch {
          // The group has ended.
        }
      };
      let forced: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        end("SIGTERM");
        forced ??= setTimeout(() => end("SIGKILL"), 5_000);
      };
      const timer = setTimeout(() => {
        // i18n-exempt: a line of the build's own log, beside the programs' English
        void note(`stopped after ${Math.round(given.limit / MINUTE)} minutes`);
        stop();
      }, given.limit);
      const exiting = () => end("SIGKILL");
      given.signal.addEventListener("abort", stop, { once: true });
      process.once("exit", exiting);
      const settle = (failure?: Error) => {
        clearTimeout(timer);
        clearTimeout(forced);
        given.signal.removeEventListener("abort", stop);
        process.removeListener("exit", exiting);
        // Nothing the program left running holds the folder for the next step.
        end("SIGKILL");
        if (given.signal.aborted) reject(new Error("Cancelled."));
        else if (failure) reject(failure);
        else resolve();
      };
      child.once("error", settle);
      child.once("exit", (code, signal) =>
        settle(code === 0 ? undefined : new Error(`${program} ended with ${code ?? signal}`)),
      );
    });
    // The program has its own hold on the log once it is started.
    await Promise.all([ended, out.close()]);
  }

  /** What a quick question to a program prints, or null when it fails. */
  async function ask(
    program: string,
    args: string[],
    given: { env: NodeJS.ProcessEnv; cwd?: string; signal?: AbortSignal; limit?: number },
  ): Promise<string | null> {
    try {
      const { stdout } = await execute(program, args, {
        env: given.env,
        cwd: given.cwd ?? dir,
        timeout: given.limit ?? 30_000,
        ...(given.signal ? { signal: given.signal } : {}),
      });
      return stdout.trim();
    } catch {
      return null;
    }
  }

  /** The requirement every build signed on this Mac meets (docs/local-code-signing.md). */
  async function storedRequirement(): Promise<string | null> {
    const folder =
      options.signingDir ||
      settingFrom(process.env, "LOCAL_CODESIGN_DIR")?.trim() ||
      join(homedir(), ".infinitary", "local-codesign");
    try {
      return (await readFile(join(folder, "designated-requirement.txt"), "utf8")).trim() || null;
    } catch {
      return null;
    }
  }

  const meets = async (app: string, requirement: string): Promise<boolean> =>
    (await ask(
      programs.codesign,
      ["--verify", "--deep", "--strict", "-R", `=${requirement}`, app],
      {
        env: env(),
        limit: LIMITS.check,
      },
    )) !== null;

  /** Only one app builds here at a time; a lock whose app is gone is no lock. */
  async function takeLock(): Promise<() => Promise<void>> {
    for (let tries = 0; tries < 2; tries++) {
      try {
        await writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
        return () => rm(lock, { force: true });
      } catch {
        const holder = Number(await readFile(lock, "utf8").catch(() => ""));
        if (holder && holder !== process.pid && alive(holder)) break;
        await rm(lock, { force: true });
      }
    }
    throw problem(m.updateBuiltBusy());
  }

  /** What must hold before anything is fetched: this app can be replaced by one signed as it is. */
  async function replaceable(): Promise<string> {
    if (!options.inApplications()) throw problem(m.updateBuiltNotInApplications());
    try {
      await access(bundle, constants.W_OK);
      await access(dirname(bundle), constants.W_OK);
    } catch {
      throw problem(m.updateBuiltUnwritable());
    }
    const requirement = await storedRequirement();
    if (!requirement || !(await meets(bundle, requirement)))
      throw problem(m.updateBuiltOtherCertificate());
    return requirement;
  }

  async function fetchMain(build: RepositoryBuild, signal: AbortSignal): Promise<string> {
    const from = remote(build.repository);
    // The person's own git settings, such as a rewritten address or a hook, have no say here.
    const quiet = {
      ...env(),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    };
    const git = (...args: string[]) =>
      run("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        env: quiet,
        signal,
        limit: LIMITS.fetch,
        cwd: source,
      });
    await mkdir(source, { recursive: true });
    // In a folder that is a repository already, this changes nothing.
    await git("init", "--quiet", `--initial-branch=${FOLLOWED_BRANCH}`);
    await git("config", "remote.origin.url", from);
    // A fetch the last run was stopped in may have left its lock.
    for (const left of ["index.lock", "shallow.lock", "HEAD.lock"])
      await rm(join(source, ".git", left), { force: true });
    await git(
      "fetch",
      "--no-tags",
      "--depth=1",
      from,
      `+refs/heads/${FOLLOWED_BRANCH}:refs/remotes/origin/${FOLLOWED_BRANCH}`,
    );
    await git(
      "checkout",
      "--quiet",
      "--force",
      "--detach",
      `refs/remotes/origin/${FOLLOWED_BRANCH}`,
    );
    const commit = await ask("git", ["rev-parse", "HEAD"], { env: quiet, cwd: source });
    if (!commit || !/^[a-f0-9]{40}$/.test(commit)) throw new Error("git named no commit");
    return commit;
  }

  /** The search path with a Node.js that can build this first on it, once every tool is there. */
  async function withTools(signal: AbortSignal): Promise<NodeJS.ProcessEnv> {
    const asked = await toolsAsked(source);
    const found = env();
    const folders = (found.PATH ?? "").split(delimiter).filter(Boolean);
    const has = (name: string) => folders.some((folder) => isExecutable(join(folder, name)));
    let node: string | undefined;
    // Homebrew keeps a numbered Node.js off the search path, in a folder of its own.
    const kegs = programs.homebrew.map((root) => join(root, "opt", `node@${asked.node}`, "bin"));
    for (const folder of [...folders, ...kegs]) {
      if (!isExecutable(join(folder, "node"))) continue;
      const version = await ask(join(folder, "node"), ["--version"], { env: found, signal });
      if (Number(/^v(\d+)\./.exec(version ?? "")?.[1] ?? 0) < asked.node) continue;
      node = folder;
      break;
    }
    if (!node)
      throw problem(
        m.updateBuiltNeedsNode({
          version: formatNumber(asked.node),
          // i18n-exempt: a program and the command that installs it, typed into Terminal
          command: `brew install node@${asked.node}`,
        }),
      );
    const tools = { ...found, PATH: [node, ...folders].join(delimiter) };
    const needs = (tool: string, command: string) =>
      problem(m.updateBuiltNeedsTool({ tool, command }));
    // Any pnpm gets the version the repository pins by itself.
    // i18n-exempt: a program and the command that installs it, typed into Terminal
    if (!has("pnpm")) throw needs("pnpm", "brew install pnpm");
    // i18n-exempt: a program and the command that installs it, typed into Terminal
    if (!has("go")) throw needs("Go", "brew install go");
    if ((await ask(programs.xcodeSelect, ["-p"], { env: found, signal })) === null)
      // i18n-exempt: a program and the command that installs it, typed into Terminal
      throw needs("Xcode Command Line Tools", "xcode-select --install");
    // Asked in the repository, pnpm answers as the version it pins, getting that one when it is another.
    const pnpm = await ask("pnpm", ["--version"], {
      env: tools,
      cwd: source,
      signal,
      limit: 5 * MINUTE,
    });
    if (signal.aborted) throw new Error("Cancelled.");
    // i18n-exempt: a line of the build's own log, beside the programs' English
    await note(`node from ${node}, pnpm ${pnpm}`);
    // i18n-exempt: a program and the command that installs it, typed into Terminal
    if (pnpm !== asked.pnpm) throw needs(`pnpm ${asked.pnpm}`, `npm install -g pnpm@${asked.pnpm}`);
    return tools;
  }

  /** The built app is this commit of this repository, whole, and signed as the installed one is. */
  async function verified(
    build: RepositoryBuild,
    commit: string,
    requirement: string,
  ): Promise<boolean> {
    const record = readBuildRecord(join(made, RESOURCES));
    if (record?.commit !== commit || record.repository !== build.repository) return false;
    return meets(made, requirement);
  }

  return {
    lastProblem: async (build) => {
      const outcome = await readSwapOutcome(dir, build.commit);
      if (!outcome) return null;
      const words = { to: outcome.to.slice(0, 7), log: logShown };
      if (outcome.stopped === "start")
        return m.updateBuiltWentBack({ ...words, from: outcome.from.slice(0, 7) });
      return outcome.stopped === "move"
        ? m.updateBuiltNotMoved(words)
        : m.updateBuiltNotClosed(words);
    },

    prepare: async (build, { signal, step }) => {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await mkdir(dirname(options.log), { recursive: true });
      const letGo = await takeLock();
      try {
        // i18n-exempt: a line of the build's own log, beside the programs' English
        await writeFile(options.log, `Update of ${build.commit}\n`, { mode: 0o600 });
        /** One step: what stopped it is said with the step's own words, unless it said its own. */
        const doing = async <T>(
          name: UpdateBuildStep,
          words: (said: { log: string }) => string,
          work: () => Promise<T>,
        ): Promise<T> => {
          step(name);
          await note(`\n== ${name}`);
          try {
            return await work();
          } catch (caught) {
            if (signal.aborted || caught instanceof RepositoryUpdateProblem) throw caught;
            await note(String(caught));
            throw problem(words({ log: logShown }));
          }
        };
        let requirement = "";
        const commit = await doing("fetch", m.updateBuiltFetchFailed, async () => {
          requirement = await replaceable();
          return fetchMain(build, signal);
        });
        if (commit === build.commit) throw problem(m.updateSourceNothingToTake());
        // An update let wait after its build is ready as it is.
        if (await verified(build, commit, requirement)) return commit;
        const tools = await doing("install", m.updateBuiltInstallFailed, async () => {
          const ready = await withTools(signal);
          const git = { env: ready, signal, limit: LIMITS.fetch, cwd: source };
          // Nothing an earlier build left is packaged. The packages go too, from pnpm's own store and
          // back in seconds: an install that finds them in place skips the repository's setup step,
          // whose files the clean has just removed. Only the built helpers are kept.
          await run("git", ["clean", "-ffdxq", "-e", "/vendor/"], git);
          await run(
            "pnpm",
            ["install", "--frozen-lockfile", "--config.confirmModulesPurge=false"],
            {
              ...git,
              limit: LIMITS.install,
            },
          );
          return ready;
        });
        await doing("build", m.updateBuiltBuildFailed, () =>
          run("pnpm", ["package:mac"], { env: tools, signal, limit: LIMITS.build, cwd: source }),
        );
        await doing("check", m.updateBuiltCheckFailed, async () => {
          if (!(await verified(build, commit, requirement)))
            throw new Error("the built app is not this commit signed as the installed app is");
        });
        await note(`\nready: ${commit}`);
        return commit;
      } finally {
        await letGo();
      }
    },

    swap: async (build, commit) => {
      const script = join(dir, "swap.sh");
      await writeFile(script, SWAP_SCRIPT, { mode: 0o700 });
      await writeSwapRequest(dir, { from: build.commit, to: commit });
      const limits = options.limits ?? SWAP_LIMITS;
      const out = await open(options.log, "a", 0o600);
      const helper = spawn(
        "/bin/sh",
        [
          script,
          String(process.pid),
          bundle,
          made,
          dir,
          build.commit,
          commit,
          programs.open,
          String(limits.quit),
          String(limits.start),
        ],
        // It outlives this app, which it waits for.
        { cwd: "/", env: env(), detached: true, stdio: ["ignore", out.fd, out.fd] },
      );
      helper.unref();
      // The helper ends while this app runs only when it did not start or gave up waiting.
      const gaveUp = new Promise<never>((_, reject) => {
        helper.once("error", reject);
        helper.once("exit", () =>
          reject(problem(m.updateBuiltNotClosed({ to: commit.slice(0, 7), log: logShown }))),
        );
      });
      try {
        await out.close();
        await Promise.race([gaveUp, options.quit().then(() => gaveUp)]);
      } catch (caught) {
        try {
          if (helper.pid !== undefined && helper.exitCode === null) process.kill(-helper.pid);
        } catch {
          // It has ended.
        }
        await clearSwap(dir);
        throw caught;
      }
    },
  };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (caught) {
    return (caught as NodeJS.ErrnoException).code === "EPERM";
  }
}
