import * as m from "@shared/i18n/messages.generated";
import type { UpdateBuildStep } from "@shared/update";
import { UPDATE_LATER, UPDATE_PROBLEMS } from "@shared/updateWords";
import { describe, expect, it, vi } from "vitest";
import type { MainRead } from "./repositoryMain";
import {
  createRepositoryUpdateChecker,
  type RepositoryUpdateDriver,
  RepositoryUpdateProblem,
} from "./repositoryUpdates";
import { type CrewWorkForUpdate, createUpdateSaving } from "./updateWork";

const FROM = "a".repeat(40);
const TO = "b".repeat(40);
const BUILD = { repository: "someone/their-fork", commit: FROM };
const PAGE = "https://github.com/someone/their-fork/compare/a...main";
const AHEAD: MainRead = {
  kind: "ahead",
  head: TO,
  behind: 3,
  changes: ["A clearer sidebar (#4)"],
  more: false,
  page: PAGE,
};

function rig(
  options: {
    main?: () => MainRead;
    driver?: Partial<RepositoryUpdateDriver> | null;
    work?: Partial<CrewWorkForUpdate>;
    build?: typeof BUILD | null;
  } = {},
) {
  const log: string[] = [];
  let clock = 0;
  const read = vi.fn(async () => (options.main ?? (() => AHEAD))());
  const opened: string[] = [];
  const updates = createRepositoryUpdateChecker({
    build: options.build === undefined ? BUILD : options.build,
    version: "0.1.30",
    channel: () => "alpha",
    read,
    now: () => clock,
    openExternal: (url) => void opened.push(url),
    saving: createUpdateSaving({
      save: async () => {
        log.push("save");
        return "saved";
      },
      release: () => void log.push("release"),
      resuming: () => [],
      ...options.work,
    }),
    ...(options.driver === null
      ? {}
      : {
          driver: {
            prepare: async () => {
              log.push("prepare");
              return TO;
            },
            swap: async () => void log.push("swap"),
            lastProblem: async () => null,
            ...options.driver,
          },
        }),
  });
  return { updates, read, log, opened, pass: (ms: number) => (clock += ms) };
}

/** A build that stops at each step until the test lets it go on, or is cancelled. */
function heldBuild() {
  let say: (step: UpdateBuildStep) => void = () => {};
  let finish: () => void = () => {};
  const prepare: RepositoryUpdateDriver["prepare"] = (_build, { signal, step }) =>
    new Promise((resolve, reject) => {
      say = step;
      finish = () => resolve(TO);
      signal.addEventListener("abort", () => reject(new Error("Cancelled.")));
    });
  return {
    prepare,
    say: (step: UpdateBuildStep) => say(step),
    finish: () => finish(),
  };
}

describe("an app that follows the repository it was built from", () => {
  it("offers main's newer commits with what changed and a page comparing them, building nothing", async () => {
    const { updates, log, opened } = rig();
    expect(await updates.getStatus()).toEqual({
      currentVersion: "aaaaaaa",
      channel: "alpha",
      latestVersion: "bbbbbbb",
      updateAvailable: true,
      releaseUrl: PAGE,
      upgradeCommand: "",
      checkedAt: 0,
      install: { asksPassword: false, restarts: true },
      source: { branch: "main", behind: 3, built: { changes: ["A clearer sidebar (#4)"] } },
    });
    await updates.openReleasePage();
    expect(opened).toEqual([PAGE]);
    expect(log).toEqual([]);
  });

  it("reads main every 4 hours, sooner after a quiet read that failed, and at each press", async () => {
    let failing = true;
    const { updates, read, pass } = rig({
      main: () => {
        if (failing) throw new Error("offline");
        return { kind: "same" };
      },
    });
    expect(await updates.getStatus()).toMatchObject({
      phase: "error",
      problem: UPDATE_PROBLEMS.checkFailed,
      updateAvailable: false,
    });
    await updates.getStatus();
    expect(read).toHaveBeenCalledTimes(1);
    failing = false;
    pass(10 * 60 * 1000);
    expect(await updates.getStatus()).toMatchObject({
      updateAvailable: false,
      notice: m.updateSourceUpToDate({ branch: "main" }),
    });
    pass(4 * 60 * 60 * 1000 - 1);
    await updates.getStatus();
    expect(read).toHaveBeenCalledTimes(2);
    pass(1);
    await updates.getStatus();
    await updates.checkNow();
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("says its commit is not in main, offering main only when main has something it lacks", async () => {
    let main: MainRead = { kind: "apart", head: null, page: PAGE };
    const { updates } = rig({ main: () => main });
    expect(await updates.checkNow()).toMatchObject({
      updateAvailable: false,
      notice: m.updateBuiltApart({ branch: "main", commit: "aaaaaaa" }),
    });
    expect(await updates.install()).toMatchObject({ ok: false });
    main = { kind: "apart", head: TO, page: PAGE };
    expect(await updates.checkNow()).toMatchObject({
      updateAvailable: true,
      latestVersion: "bbbbbbb",
      source: { built: { apart: true, changes: [] } },
    });
  });

  it("says a copy with no record cannot update itself, and reads nothing", async () => {
    const { updates, read } = rig({ build: null });
    const status = await updates.checkNow();
    expect(status).toMatchObject({
      currentVersion: "0.1.30",
      updateAvailable: false,
      problem: m.updateBuiltNoRecord(),
    });
    expect(status.install).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it("only says what is new where it cannot build", async () => {
    const { updates } = rig({ driver: null });
    const status = await updates.getStatus();
    expect(status.updateAvailable).toBe(true);
    expect(status.install).toBeUndefined();
    expect(await updates.install()).toEqual({
      ok: false,
      problem: m.updateSourceNothingToTake(),
    });
  });

  it("builds while the app works, naming each step, then saves the work and swaps", async () => {
    const held = heldBuild();
    const { updates, read, log } = rig({ driver: { prepare: held.prepare } });
    await updates.getStatus();
    const installed = updates.install();
    for (const step of ["fetch", "install", "build", "check"] as const) {
      held.say(step);
      expect(await updates.getStatus()).toMatchObject({
        phase: "downloading",
        source: { built: { step } },
      });
      // No work is stopped while it builds.
      expect(log).toEqual([]);
    }
    expect(await updates.install()).toMatchObject({ ok: false });
    held.finish();
    expect(await installed).toEqual({ ok: true });
    expect(log).toEqual(["save", "swap"]);
    // The window asks several times a second meanwhile; GitHub is asked once.
    expect(read).toHaveBeenCalledTimes(1);
    expect(await updates.getStatus()).toMatchObject({ phase: "installing" });
  });

  it("stops the build at Cancel, with the update still offered and no work touched", async () => {
    const held = heldBuild();
    const { updates, log } = rig({ driver: { prepare: held.prepare } });
    await updates.getStatus();
    const installed = updates.install();
    const after = await updates.later?.();
    expect(await installed).toEqual({ ok: false, later: true, problem: UPDATE_LATER });
    expect(after).toMatchObject({ updateAvailable: true });
    expect(after?.phase).toBeUndefined();
    expect(after?.problem).toBeUndefined();
    expect(log).toEqual([]);
  });

  it("lets the save go at Update later, once the app is built", async () => {
    let saving = false;
    const { updates, log } = rig({
      work: {
        save: ({ signal }) =>
          new Promise((resolve) => {
            saving = true;
            signal.addEventListener("abort", () => resolve("withdrawn"));
          }),
      },
    });
    await updates.getStatus();
    const installed = updates.install();
    await vi.waitFor(() => expect(saving).toBe(true));
    await updates.later?.();
    expect(await installed).toMatchObject({ ok: false, later: true });
    expect(log).toEqual(["prepare"]);
  });

  it("keeps the running app and says the step that failed, until the next press", async () => {
    let words: string | null = "The new app did not build.";
    const { updates, log } = rig({
      driver: {
        prepare: async () => {
          if (words) throw new RepositoryUpdateProblem(words);
          return TO;
        },
      },
    });
    await updates.getStatus();
    expect(await updates.install()).toEqual({ ok: false, problem: words });
    expect(await updates.getStatus()).toMatchObject({ problem: words, updateAvailable: true });
    expect(log).toEqual([]);
    words = null;
    expect(await updates.install()).toEqual({ ok: true });
  });

  it("lets the saved work carry on when the swap does not happen", async () => {
    const { updates, log } = rig({
      driver: {
        swap: async () => {
          throw new RepositoryUpdateProblem("It took too long to close.");
        },
      },
    });
    await updates.getStatus();
    expect(await updates.install()).toEqual({ ok: false, problem: "It took too long to close." });
    expect(log).toEqual(["prepare", "save", "release"]);
    expect((await updates.getStatus()).phase).toBeUndefined();
  });

  it("says after a start how the last update ended, when this copy was put back", async () => {
    const { updates } = rig({ driver: { lastProblem: async () => "It went back." } });
    expect(await updates.getStatus()).toMatchObject({
      problem: "It went back.",
      updateAvailable: true,
    });
  });
});
