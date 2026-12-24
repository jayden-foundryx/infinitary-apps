import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type ElectronApplication, _electron as electron, expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { SOURCE_RUN_COPY_DIR } from "../../src/core/storage/sourceRunCopy";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { DEV_USER_DATA_FOLDER, RELEASE_USER_DATA_FOLDER } from "../../src/shared/userDataFolders";
import { scratchDir } from "../helpers/scratchDirs";
import { builtAppDir, closeApp, launchApp } from "./launch";
import { writeMockClaudeClient } from "./mockClaudeClient";
import { readSavedData } from "./savedData";
import { MAC_ONLY_TAG } from "./tags";

/**
 * Which folder a run really opens (src/shared/userDataFolders.ts). A run from
 * source opens the development folder, and the installed release's only when
 * INFINITARY_RELEASE_DATA asks, so the unpackaged app is launched each way
 * with NO isolated dir over a record the installed app left and asked where
 * its userData is, with macOS's home pinned to a
 * throwaway directory - `CFFIXED_USER_HOME` is what Electron's appData
 * follows; HOME alone does not move it. The packaged
 * flavors are checked the same way against a built bundle by
 * scripts/check-user-data-dir.sh (the dev bundle in verify.yml, the signed
 * release in release.yml): Playwright cannot attach to a fused build.
 */

test.skip(process.platform !== "darwin", "CFFIXED_USER_HOME is macOS's");

const titles = (dir: string) =>
  readSavedData(dir, (saved) => saved.prepare("SELECT id, title FROM tasks").all());

/** A throwaway home holding the record the installed app left, with one task, and a development folder. */
function homeWithRecord() {
  const home = realpathSync(scratchDir("infinitary-flavor-home-"));
  const appSupport = join(home, "Library", "Application Support");
  const release = join(appSupport, RELEASE_USER_DATA_FOLDER);
  const development = join(appSupport, DEV_USER_DATA_FOLDER);
  const installed = openDatabase(release);
  seedTask(new TaskService({ db: installed, strict: true }), {
    id: "installed-task",
    title: "Write the release notes",
    status: "completed",
  });
  installed.close();
  mkdirSync(development);
  // e2e-fixture: input -- the folder an earlier pnpm dev left.
  writeFileSync(join(development, "left-by-pnpm-dev"), "kept\n");
  return { home, release, development };
}

/** The unpackaged app over `home` with nothing isolating its data, once its window answers. */
async function launchFromSource(home: string, extra: Record<string, string> = {}) {
  const inherited = { ...(process.env as Record<string, string>) };
  delete inherited.INFINITARY_USER_DATA_DIR;
  delete inherited.INFINITARY_RELEASE_DATA;
  return electron.launch({
    artifactsDir: scratchDir("infinitary-pw-artifacts-"),
    args: [builtAppDir(), "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    env: {
      ...inherited,
      ELECTRON_RENDERER_URL: "",
      HOME: home,
      CFFIXED_USER_HOME: home,
      INFINITARY_HIDE_WINDOW: "1",
      PI_OFFLINE: "1",
      INFINITARY_VOICE_MODEL_READY: "1",
      INFINITARY_CLAUDE_CLI: writeMockClaudeClient(join(home, "claude-stub")),
      ...extra,
    },
  });
}

async function userDataOnceUp(app: ElectronApplication): Promise<string> {
  const page = await app.firstWindow();
  await expect
    .poll(() => page.evaluate(() => window.infinitary.app.healthcheck()))
    .toMatchObject({ ok: true });
  expect(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()),
  ).toBe(false);
  return realpathSync(await app.evaluate(({ app }) => app.getPath("userData")));
}

test("an unpackaged run opens <appData>/infinitary-dev and leaves the installed app's folder as it is", {
  tag: MAC_ONLY_TAG,
}, async () => {
  const { home, release, development } = homeWithRecord();
  const before = readdirSync(release).sort();
  const record = readFileSync(join(release, "firstmate.db"));
  const app = await launchFromSource(home);
  try {
    expect(await userDataOnceUp(app)).toBe(development);
  } finally {
    await closeApp(app);
  }
  expect(existsSync(join(development, "firstmate.db"))).toBe(true);
  expect(existsSync(join(development, "left-by-pnpm-dev"))).toBe(true);
  expect(readdirSync(release).sort()).toEqual(before);
  expect(readFileSync(join(release, "firstmate.db")).equals(record)).toBe(true);
});

test("an unpackaged run asked for the installed app's data opens <appData>/infinitary, keeping a copy of its record first", {
  tag: MAC_ONLY_TAG,
}, async () => {
  const { home, release, development } = homeWithRecord();
  const app = await launchFromSource(home, { INFINITARY_RELEASE_DATA: "1" });
  try {
    expect(await userDataOnceUp(app)).toBe(release);
    // The copy it kept before opening the record holds the record as the installed app left it.
    expect(titles(join(release, SOURCE_RUN_COPY_DIR))).toEqual([
      { id: "installed-task", title: "Write the release notes" },
    ]);
    expect(readdirSync(development)).toEqual(["left-by-pnpm-dev"]);
  } finally {
    await closeApp(app);
  }
  expect(titles(release)).toContainEqual({
    id: "installed-task",
    title: "Write the release notes",
  });
});

test("INFINITARY_USER_DATA_DIR still wins on an unpackaged run", {
  tag: MAC_ONLY_TAG,
}, async () => {
  const launched = await launchApp();
  try {
    const userData = await launched.app.evaluate(({ app }) => app.getPath("userData"));
    expect(realpathSync(userData)).toBe(realpathSync(launched.userDataDir));
    await expect.poll(() => existsSync(join(launched.userDataDir, "firstmate.db"))).toBe(true);
  } finally {
    await launched.close();
  }
});
