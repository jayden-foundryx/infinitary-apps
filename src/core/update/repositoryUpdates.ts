import * as m from "@shared/i18n/messages.generated";
import type {
  UpdateBuildStep,
  UpdateChannel,
  UpdateInstallResult,
  UpdateStatus,
} from "@shared/update";
import { UPDATE_LATER, UPDATE_PROBLEMS } from "@shared/updateWords";
import { FOLLOWED_BRANCH, type RepositoryBuild } from "./repositoryBuild";
import { type MainRead, readMain } from "./repositoryMain";
import { cannotFollow, type UpdateChecker } from "./updateChecker";
import { type UpdateSaving, withUpdateWork } from "./updateWork";

/**
 * The update mode of an app built from a repository on this computer
 * (docs/alpha.md, "Updates built on this Mac"): it follows that repository's
 * main and never reads a release. Update and restart builds main's newest
 * commit in a folder the app manages while the app stays open, then saves
 * the crew's work, swaps the app and starts it again. Nothing is built
 * before the person presses it.
 */

// A check at most every 4 hours, as an installed copy's; a quiet one that failed tries sooner.
const DEFAULT_INTERVAL_MS = 4 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;

/** What stopped an update, in the person's words. */
export class RepositoryUpdateProblem extends Error {}

/** What builds and swaps the app on this computer; the checker owns when and what is said. */
export type RepositoryUpdateDriver = {
  /**
   * Builds, signs and verifies main's newest commit, saying each step as it
   * starts, and answers the commit. The installed app is not touched.
   * Rejects with a `RepositoryUpdateProblem`, or anything once `signal` aborts.
   */
  prepare: (
    build: RepositoryBuild,
    options: { signal: AbortSignal; step: (step: UpdateBuildStep) => void },
  ) => Promise<string>;
  /**
   * Swaps in the app `prepare` made of `commit` once this one has quit, and
   * quits it. Rejects when this app is still running and was not replaced.
   */
  swap: (build: RepositoryBuild, commit: string) => Promise<void>;
  /** The words for how the last swap ended, when this copy was kept. */
  lastProblem: (build: RepositoryBuild) => Promise<string | null>;
};

export type RepositoryUpdates = {
  driver: RepositoryUpdateDriver;
  build?: RepositoryBuild;
  api?: string;
};

export type RepositoryUpdateOptions = {
  /** Null when this copy does not say what it was built from. */
  build: RepositoryBuild | null;
  /** What the status names as this copy when it has no record. */
  version: string;
  /** Required by the status's shape; a locally built copy follows no release channel. */
  channel: () => UpdateChannel;
  saving: UpdateSaving;
  /** Absent where this app cannot build and replace itself; it then only says what is new. */
  driver?: RepositoryUpdateDriver;
  openExternal: (url: string) => void | Promise<void>;
  read?: (build: RepositoryBuild) => Promise<MainRead>;
  intervalMs?: number;
  now?: () => number;
};

const short = (commit: string) => commit.slice(0, 7);

export function createRepositoryUpdateChecker(options: RepositoryUpdateOptions): UpdateChecker {
  const { build, saving, driver } = options;
  const read = options.read ?? ((from) => readMain(from));
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());
  /** The last answer, and when a quiet check is next due. */
  let found: MainRead | undefined;
  let checkedAt: number | undefined;
  let dueAt = 0;
  let checkFailed = false;
  let reading: Promise<void> | undefined;
  // Said until the person starts another update.
  let lastProblem: string | null = null;
  /** Reads once how the swap that started this copy ended. */
  let started: Promise<void> | undefined;
  const start = () => {
    started ??= (async () => {
      if (build && driver) lastProblem = await driver.lastProblem(build).catch(() => null);
    })();
    return started;
  };
  let building: { controller: AbortController; step: UpdateBuildStep } | undefined;
  let installing = false;
  let inFlight: Promise<UpdateInstallResult> | undefined;

  const base = (): UpdateStatus => ({
    currentVersion: build ? short(build.commit) : options.version,
    channel: options.channel(),
    latestVersion: null,
    updateAvailable: false,
    releaseUrl: null,
    upgradeCommand: "",
    ...(checkedAt !== undefined ? { checkedAt } : {}),
  });

  function status(): UpdateStatus {
    if (!build) {
      const { checkedAt: _never, ...known } = base();
      return {
        ...known,
        source: { branch: FOLLOWED_BRANCH, behind: 0, built: { changes: [] } },
        problem: m.updateBuiltNoRecord(),
      };
    }
    const apart = found?.kind === "apart";
    const ahead = found?.kind === "ahead" ? found : undefined;
    const head = found && found.kind !== "same" ? found.head : null;
    const said: UpdateStatus = {
      ...base(),
      latestVersion: head ? short(head) : null,
      updateAvailable: head !== null,
      releaseUrl: found && found.kind !== "same" ? found.page : null,
      source: {
        branch: FOLLOWED_BRANCH,
        behind: ahead?.behind ?? 0,
        built: {
          changes: ahead?.changes ?? [],
          ...(ahead?.more ? { more: true as const } : {}),
          ...(apart ? { apart: true as const } : {}),
          ...(building ? { step: building.step } : {}),
        },
      },
      ...(head && driver ? { install: { asksPassword: false, restarts: true } } : {}),
    };
    if (building) return { ...said, phase: "downloading" };
    if (installing) return { ...said, phase: "installing" };
    if (lastProblem) return { ...said, problem: lastProblem };
    if (checkFailed) return { ...said, phase: "error", problem: UPDATE_PROBLEMS.checkFailed };
    if (head) return said;
    if (apart) return { ...said, notice: apartWords(build.commit) };
    if (found) return { ...said, notice: m.updateSourceUpToDate({ branch: FOLLOWED_BRANCH }) };
    return said;
  }

  /** One read at a time; a pressed check and a quiet one join. */
  function check(): Promise<void> {
    if (!build) return Promise.resolve();
    reading ??= read(build)
      .then(
        (answer) => {
          found = answer;
          checkedAt = now();
          checkFailed = false;
          dueAt = now() + intervalMs;
        },
        () => {
          checkFailed = true;
          dueAt = now() + Math.min(RETRY_MS, intervalMs);
        },
      )
      .finally(() => {
        reading = undefined;
      });
    return reading;
  }

  const answer = () => withUpdateWork(status(), saving);

  function install(): Promise<UpdateInstallResult> {
    if (inFlight) return Promise.resolve({ ok: false, problem: m.updateSourceAlreadyUpdating() });
    inFlight = installOnce().then((result) => {
      inFlight = undefined;
      building = undefined;
      // Swapped, the app is quitting: it says Updating until it has.
      if (!result.ok) installing = false;
      return result;
    });
    return inFlight;
  }

  async function installOnce(): Promise<UpdateInstallResult> {
    if (!build || !driver || !found || found.kind === "same" || !found.head)
      return { ok: false, problem: m.updateSourceNothingToTake() };
    lastProblem = null;
    const own = { controller: new AbortController(), step: "fetch" as UpdateBuildStep };
    building = own;
    let commit: string;
    try {
      commit = await driver.prepare(build, {
        signal: own.controller.signal,
        step: (step) => {
          own.step = step;
        },
      });
    } catch (caught) {
      if (own.controller.signal.aborted) return { ok: false, later: true, problem: UPDATE_LATER };
      return failed(caught, m.updateNotInstalled());
    }
    // Cancel came as the build ended: what it made waits for the next press.
    if (own.controller.signal.aborted) return { ok: false, later: true, problem: UPDATE_LATER };
    building = undefined;
    installing = true;
    if (!(await saving.save())) return { ok: false, later: true, problem: UPDATE_LATER };
    try {
      await driver.swap(build, commit);
      return { ok: true };
    } catch (caught) {
      // Nothing was replaced: the work the save stopped carries on.
      saving.release();
      return failed(caught, m.updateSourceNotAsked());
    }
  }

  function failed(caught: unknown, otherwise: string): UpdateInstallResult {
    if (!(caught instanceof RepositoryUpdateProblem))
      console.warn("[update] the repository update stopped:", caught);
    lastProblem = caught instanceof RepositoryUpdateProblem ? caught.message : otherwise;
    return { ok: false, problem: lastProblem };
  }

  return {
    getStatus: async () => {
      await start();
      // While it updates the window asks several times a second, from what is known.
      if (!inFlight && now() >= dueAt) await check();
      return answer();
    },
    checkNow: async () => {
      await start();
      if (!inFlight) await check();
      return answer();
    },
    openReleasePage: async () => {
      if (found && found.kind !== "same") await options.openExternal(found.page);
    },
    install,
    later: async () => {
      if (building) {
        building.controller.abort();
        await inFlight;
      } else if (saving.later()) await inFlight;
      return answer();
    },
    // It builds only what its repository's main has, never another computer's version.
    follow: async () => cannotFollow("installation"),
  };
}

/** This copy's commit is not in the branch it follows. */
export const apartWords = (commit: string): string =>
  m.updateBuiltApart({ branch: FOLLOWED_BRANCH, commit: short(commit) });
