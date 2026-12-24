import { expect, type Page, test } from "@playwright/test";
import { agentHoverFixture } from "./agentHoverFixture";
import { nextFrame } from "./crew";
import { type LaunchedApp, launchApp } from "./launch";
import { clearOfLosses, resizeWindow } from "./layout";
import { movePanelTo } from "./panelLayout";
import {
  expandDock,
  expectRailsDrawn,
  expectRecordBody,
  keySummary,
  linkedTaskKeys,
  nowFrame,
  pressRow,
  recordFrame,
  restOnFramedKey,
  restOnRow,
  rowSummaryBody,
  showRecordTab,
} from "./rails";

/**
 * Issue #44 and the accepted review: a crewmate's summary, opened from its
 * Tasks row or from a task key inside a record, stays readable beside both
 * rails in both text directions. Real panel frames need the desktop shell;
 * task facts and pairing come from their existing owners.
 */
const TITLE =
  "Keep keyboard focus on the selected result when a background refresh updates the task board";
const LANGUAGES = ["en", "ar"] as const;

async function prepare(launched: LaunchedApp) {
  const { page, app } = launched;
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await resizeWindow(app, page, { width: 1024, height: 800 });
  await expandDock(page, "now");
  await expandDock(page, "activity");
  await expect(nowFrame(page).locator("[data-now-row]").first()).toBeVisible();
  await expect(page.locator("[data-card-stack-open]")).toHaveCount(0);
}

async function language(page: Page, choice: (typeof LANGUAGES)[number]) {
  await page.mouse.move(20, 50);
  await page.evaluate(
    async (language) =>
      window.infinitary.settings.setAppearance({
        ...(await window.infinitary.settings.getAppearance()),
        language,
      }),
    choice,
  );
  await expect(page.locator("html")).toHaveAttribute("lang", choice);
  await expect(nowFrame(page).locator("[data-now-row]").first()).toBeVisible();
  await nextFrame(page);
}

/** Tasks on `side` and Activity across from it, read back from the rails
 * themselves: the layout write returns before the rails redraw, and a wait
 * for drawn pages that runs first passes on the panels' old places. */
async function placeTasks(page: Page, side: "left" | "right") {
  const across = side === "right" ? "left" : "right";
  await movePanelTo(page, "activity", { x: across, y: "top" });
  await movePanelTo(page, "now", { x: side, y: "top" });
  await expect(page.locator(`[data-rail="${side}"] > [data-side-panel="now"]`)).toBeVisible();
  await expect(
    page.locator(`[data-rail="${across}"] > [data-side-panel="activity"]`),
  ).toBeVisible();
}

test("a row's summary and a task key's clear both rails in both text directions", async () => {
  const launched = await launchApp({
    ...agentHoverFixture(TITLE, { tall: true }),
    withMockProvider: true,
  });
  try {
    await prepare(launched);
    const { page } = launched;
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const task = board.tasks.find((task) => task.status === "active");
    if (!task) throw new Error("No live task to inspect from Tasks");
    for (const choice of LANGUAGES) {
      await language(page, choice);
      for (const side of ["right", "left"] as const) {
        await test.step(`${choice}, Tasks on the ${side}`, async () => {
          await placeTasks(page, side);
          await expectRailsDrawn(page);
          await page.mouse.move(20, 50);
          await restOnRow(page, task.key);
          await expect(rowSummaryBody(page)).toHaveAttribute("data-crew-summary", task.id);
          expect(await clearOfLosses(page, rowSummaryBody(page))).toEqual([]);
        });
      }
    }
    // Task-key summaries share the physical positioning rule, too. The
    // record's activity contains its actual dependency-link events; Info's
    // dependency keys are window-drawn facts, not part of the body frame.
    await pressRow(page, task.key);
    await expectRecordBody(page);
    await showRecordTab(page, "activity");
    await restOnFramedKey(
      page,
      linkedTaskKeys(recordFrame(page).locator('[data-record-section="timeline"]')).first(),
    );
    const summary = keySummary(page).locator("[data-crew-summary]");
    await expect(summary).toBeVisible();
    expect(await clearOfLosses(page, summary)).toEqual([]);
  } finally {
    await launched.close();
  }
});
