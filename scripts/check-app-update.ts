#!/usr/bin/env node
/**
 * Proves on this Mac what no Linux run can: that the installed app could
 * update itself (docs/alpha.md, "Updates built on this Mac"). It runs the
 * app's own builder with the short search path an app opened from Finder
 * gets, so it fetches, installs, builds, signs and verifies main's newest
 * commit in the folder the app manages, and says each step. It never quits,
 * moves or replaces an app; what it builds is what the app's next Update
 * and restart uses.
 *
 *   node scripts/check-app-update.ts                       # /Applications/Infinitary Dev.app
 *   node scripts/check-app-update.ts "/path/to/The App.app"
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openModuleRunner } from "./moduleRunner.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = resolve(process.argv[2] ?? "/Applications/Infinitary Dev.app");

async function main(): Promise<number> {
  if (process.platform !== "darwin") {
    console.error("This check needs a Mac: it builds and signs the app.");
    return 1;
  }
  const runner = await openModuleRunner();
  try {
    const { readBuildRecord } = await runner.import<typeof import("../src/core/update/repositoryBuild.ts")>(join(root, "src/core/update/repositoryBuild.ts"));
    const { createRepositoryBuilder } = await runner.import<typeof import("../src/core/update/repositoryBuilder.ts")>(join(root, "src/core/update/repositoryBuilder.ts"));
    const { readMain } = await runner.import<typeof import("../src/core/update/repositoryMain.ts")>(join(root, "src/core/update/repositoryMain.ts"));
    const { captureLoginPath } = await runner.import<typeof import("../src/core/hostEnv.ts")>(join(root, "src/core/hostEnv.ts"));
    const build = readBuildRecord(join(bundle, "Contents", "Resources"));
    if (!build) {
      console.error(`${bundle} does not say which repository it was built from.`);
      console.error("Build it once by hand from a clone that has this change, then check again.");
      return 1;
    }
    console.log(`Installed: ${build.commit.slice(0, 7)} of ${build.repository}`);
    const main = await readMain(build);
    if (main.kind === "same") {
      console.log("Up to date with main, so there is nothing to build.");
      return 0;
    }
    // What an app opened from Finder starts with; the login shell adds the rest, as in the app.
    process.env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
    await captureLoginPath();
    const log = join(mkdtempSync(join(tmpdir(), "infinitary-update-check-")), "app-update.log");
    console.log(`Log: ${log}`);
    const builder = createRepositoryBuilder({
      bundle,
      inApplications: () => true,
      log,
      quit: async () => {},
    });
    const cancel = new AbortController();
    process.once("SIGINT", () => cancel.abort());
    const commit = await builder.prepare(build, {
      signal: cancel.signal,
      step: (step) => console.log(`- ${step}`),
    });
    console.log(`Built, signed and verified ${commit.slice(0, 7)}. The installed app is unchanged.`);
    console.log("Not checked: the swap itself, which Update and restart in the app does.");
    return 0;
  } catch (caught) {
    console.error(caught instanceof Error ? caught.message : String(caught));
    return 1;
  } finally {
    await runner.close();
  }
}

process.exitCode = await main();
