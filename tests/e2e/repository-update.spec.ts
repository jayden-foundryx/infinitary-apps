import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { UPDATE_LATER, UPDATE_WORDS } from "../../src/shared/updateWords";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { heroShot, regionShot } from "./pictures";
import { settingRow } from "./settings";
import { commandSearch, pressWindowKey, runFromSearch, typeInto } from "./windowKeys";

const FROM = "1a2b3c4".padEnd(40, "0");
const TO = "5d6e7f8".padEnd(40, "0");
const REPOSITORY = "someone/their-fork";
/** The titles of the two pull requests merged since the app's commit. */
const OLDER = "Sessions in a sidebar";
const NEWER = "Quieter update notices";

/**
 * An app built from a repository (docs/alpha.md, "Updates built on this Mac"):
 * a stand-in for GitHub on loopback answers the comparison, and the build's
 * steps and the swap are the app's stand-in's (`repositoryUpdateStandIn.ts`),
 * each step held until the test writes its file.
 */
async function builtApp(newer: boolean) {
  const dir = scratchDir("infinitary-repository-update-");
  const asked: string[] = [];
  const commit = (sha: string, parent: string, message: string) => ({
    sha,
    parents: [{ sha: parent }],
    commit: { message },
  });
  const middle = "9".repeat(40);
  const commits = newer
    ? [
        commit(middle, FROM, `Merge pull request #13 from someone/x\n\n${OLDER}`),
        commit(TO, middle, `Merge pull request #14 from someone/y\n\n${NEWER}`),
      ]
    : [];
  const github = createServer((request, response) => {
    asked.push(request.url ?? "");
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        status: newer ? "ahead" : "identical",
        total_commits: commits.length,
        commits,
      }),
    );
  });
  await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
  const api = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;
  const standIn = { repository: REPOSITORY, commit: FROM, api, builds: TO, dir };
  const launched = await launchApp({
    env: { INFINITARY_REPOSITORY_UPDATE_STAND_IN: JSON.stringify(standIn) },
  });
  return {
    ...launched,
    asked,
    swapped: () => {
      const file = join(dir, "swapped");
      return existsSync(file) ? readFileSync(file, "utf8") : null;
    },
    /** Lets a step end: done, or stopped with these words. */
    end: (step: string, words = "") => writeFileSync(join(dir, step), words),
    close: async () => {
      await launched.close();
      github.close();
    },
  };
}

// The owner's ask: the installed app updates from their own repository in one press.
// Fixture: the stand-ins above, two merged pull requests ahead, and an isolated app.
// Completion: the swap's commit and the app's own exit, with every step driven by keys.
test("an app built from its repository says what changed there, builds it, and swaps it in", async () => {
  const running = await builtApp(true);
  const { app, page } = running;
  try {
    await runFromSearch(app, page, "updates.show");
    const panel = page.locator("[data-update-channel]");
    const line = panel.locator("[data-update-line]");
    await expect(line).toContainText(
      m.updateSourceAvailable({ branch: "main", count: 2, commit: TO.slice(0, 7) }),
    );
    await expect(line).toContainText(m.updateBuiltHow());
    await expect(panel.locator("[data-update-changes] li")).toHaveText([
      `${NEWER} (#14)`,
      `${OLDER} (#13)`,
    ]);
    await regionShot(panel, test.info().outputPath("repository-update-offer.png"));
    await heroShot(app, page, {
      region: panel,
      name: "update-from-your-repository",
      dir: test.info().outputPath("hero"),
    });

    await expect(panel.getByRole("button", { name: UPDATE_WORDS.check })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button", { name: UPDATE_WORDS.restart })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(line).toHaveText(m.updateBuiltStepFetch());
    running.end("fetch");
    await expect(line).toHaveText(m.updateBuiltStepInstall());
    running.end("install");
    await expect(line).toHaveText(m.updateBuiltStepBuild());
    await regionShot(panel, test.info().outputPath("repository-update-building.png"));

    // Cancel, from the keyboard: the offer stays, and nothing was swapped.
    await runFromSearch(app, page, "updates.later");
    await expect(line).toContainText(UPDATE_LATER);
    await expect(panel.getByRole("button", { name: UPDATE_WORDS.restart })).toBeEnabled();
    expect(running.swapped()).toBeNull();

    // A step that fails says so and keeps the app open, in Settings too.
    running.end("build", m.updateBuiltBuildFailed({ log: "~/logs/app-update.log" }));
    await panel.getByRole("button", { name: UPDATE_WORDS.restart }).click();
    await expect(line).toContainText(m.updateBuiltBuildFailed({ log: "~/logs/app-update.log" }));
    await page.keyboard.press("Escape");
    await runFromSearch(app, page, "updates.check");
    const row = settingRow(page, "version");
    await expect(row.locator("[data-update-line]")).toContainText(
      m.updateBuiltBuildFailed({ log: "~/logs/app-update.log" }),
    );
    await expect(row.locator("[data-update-changes] li")).toHaveCount(2);
    await regionShot(row, test.info().outputPath("repository-update-failed-settings.png"));

    running.end("build");
    running.end("check");
    const exited = once(app.process(), "exit");
    await row.getByRole("button", { name: UPDATE_WORDS.retry }).click();
    await exited;
    expect(running.swapped()).toBe(TO);
    expect(running.asked.every((url) => url.startsWith(`/repos/${REPOSITORY}/`))).toBe(true);
  } finally {
    await running.close();
  }
});

// The owner's ask: a main with nothing new says so.
// Fixture: the same stand-ins with main at the app's own commit.
// Completion: the Version row's words and the refused update command.
test("an app at its repository's newest commit says it is up to date", async () => {
  const running = await builtApp(false);
  const { app, page } = running;
  try {
    await runFromSearch(app, page, "updates.check");
    const row = settingRow(page, "version");
    await expect(row.locator("[data-update-line]")).toContainText(
      m.updateSourceUpToDate({ branch: "main" }),
    );
    // No release channel to choose: it follows its repository.
    await expect(settingRow(page, "update-channel")).toHaveCount(0);
    await regionShot(row, test.info().outputPath("repository-update-current-settings.png"));
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await typeInto(search.field, m.commandUpdatesShow());
    await expect(search.row("updates.show")).toContainText(m.refuseNoUpdateIsAvailable());
  } finally {
    await running.close();
  }
});
