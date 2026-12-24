import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import {
  dependencyWaitWords,
  taskStatusLabel,
  taskStatusOf,
} from "../../src/shared/taskPresentation";
import type { TaskView } from "../../src/shared/tasks";
import { taskWaitSummary, taskWaitText } from "../../src/shared/taskWaits";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mockModels";
import {
  expandDock,
  expectRecordBody,
  hideRecord,
  nowRow,
  pressRow,
  recordBar,
  recordBarButton,
  recordCard,
  rowSummary,
} from "./rails";
import { BOARD_PANEL, boardsOnStage, boardTile, hideBoard, openBoardButton } from "./taskBoard";
import { focusOn, pressKey } from "./windowKeys";

/**
 * INF-38, the captain's "Approve and build" of "Show why a crewmate is
 * waiting": nothing at a glance said what a crewmate waited on or since when
 * (INF-1137 friction 5). Here a started crewmate whose blocker was linked
 * after it started, with queued work waiting on it, has its tile, Tasks row
 * and summary name the wait and when it was recorded; and when the blocker is
 * dropped the wait clears.
 */

/** The task board's card anywhere on the stage, still leaving or not. */
function boardPages(page: Page) {
  return page.locator(`[data-panel-card="${BOARD_PANEL}/board"]`);
}

function fixture(): string {
  const userDataDir = scratchDir("infinitary-waiting-crewmate-");
  const db = openDatabase(userDataDir);
  // A wait's time names its day only when that day is not today, and the app reads today from a
  // minute clock (useMinute) that can trail this test's by up to a minute, so around midnight the
  // two could disagree on today (INF-4246). These tasks and their links were written yesterday, so
  // the wait's recorded day is off today on both clocks.
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const tasks = new TaskService({ db, strict: true, now: () => yesterday.getTime() });
  for (const [id, title] of [
    ["blocker", "Fix the harbour map tiles"],
    ["waiter", "Draw the harbour map legend"],
  ] as const) {
    const worktreeDir = join(userDataDir, "worktrees", id);
    mkdirSync(worktreeDir, { recursive: true });
    const model = { provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID };
    seedTask(tasks, { id, title, status: "idle", worktreeDir, model });
  }
  seedTask(tasks, { id: "queued", title: "Print the harbour map", status: "queued" });
  // The waiter started first; its blocker is linked afterwards.
  tasks.graph.link("blocker", "waiter", "blocks", "crewmate");
  tasks.graph.link("waiter", "queued", "blocks", "host");
  db.close();
  return userDataDir;
}

test("a started crewmate idle on one blocker, past queued work, has its tile, row and summary name the wait", async () => {
  const app = await launchApp({ userDataDir: fixture(), withMockProvider: true });
  try {
    const { page } = app;
    await resizeWindow(app.app, page, { width: 1280, height: 1000 });
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const row = (id: string): TaskView => {
      const task = board.tasks.find((each) => each.id === id);
      if (!task) throw new Error(`Missing fixture task ${id}`);
      return task;
    };
    const blocker = row("blocker");
    const waiter = row("waiter");
    expect(waiter).toMatchObject({
      status: "active",
      blockedBy: [blocker.key],
      workPosture: { state: "idle", reason: "dependency" },
    });
    expect(row("queued").blockedBy).toEqual([waiter.key]);
    const since = waiter.blockedSince?.[blocker.key];
    if (since === undefined) throw new Error("The wait's recorded time is missing");
    const reading = taskStatusOf(waiter);
    expect(reading.reason).toBe(dependencyWaitWords([blocker.key]));

    // Section 1: the Tasks row and its summary, from the keyboard.
    await expandDock(page, "now");
    const waiterRow = nowRow(page, waiter.key);
    await expect(waiterRow.locator("[data-now-word]")).toHaveText(" · waiting");
    await expect(waiterRow.locator("[data-task-mark]")).toHaveAttribute(
      "aria-label",
      taskStatusLabel(reading),
    );
    await focusOn(waiterRow);
    await expect(rowSummary(page)).toBeVisible();
    const summary = rowSummary(page).locator("[data-crew-summary]");
    // INF-2528, the captain's direction B: the preview keeps the short
    // status and names the blocker by its key alone.
    await expect(summary.locator('[data-task-fact="status"]')).toHaveText(taskStatusLabel(reading));
    await expect(summary.locator(`[data-crew-blocked-wait="${blocker.key}"]`)).toHaveText(
      blocker.key,
    );
    // The exact recorded date is the task card's (INF-2215).
    const dependency = waiter.waits?.find((wait) => wait.kind === "dependency");
    if (!dependency) throw new Error("Missing the standing dependency wait");
    expect(dependency.since).toBe(since);
    await pressKey(waiterRow, "Enter");
    await expect(recordCard(page)).toHaveAttribute("data-task-record", "waiter");
    await expectRecordBody(page);
    await expect(recordCard(page).locator("[data-record-attention-title]")).toContainText(
      taskWaitText(dependency, Date.now()),
    );
    await hideRecord(page).click();
    await expect(recordCard(page)).toHaveCount(0);

    // Section 2: the task board's tile.
    await openBoardButton(page).click();
    const tile = boardTile(page, waiter.key);
    const grouped = taskWaitSummary(waiter.waits ?? [], Date.now());
    if (!grouped) throw new Error("Missing grouped tile wait");
    await expect(tile.locator("[data-board-status]")).toContainText(reading.word);
    await expect(tile.locator("[data-board-wait]")).toContainText(grouped.names);
    // INF-6805: a wait with no recorded event shows no time, never "time unknown".
    expect(grouped.event).toBeNull();
    await expect(tile.locator("[data-board-wait-event]")).toHaveCount(0);
    await expect(tile.locator("[data-board-wait-since]")).toHaveCount(0);
    await hideBoard(page).click();
    await expect(boardsOnStage(page)).toHaveCount(0);
    // The board's own Tasks page leaves the stage after its card does.
    await expect(boardPages(page)).toHaveCount(0);

    // Section 3: the captain drops the blocker. The wait clears everywhere.
    await pressRow(page, blocker.key);
    await expect(recordCard(page)).toHaveAttribute("data-task-record", "blocker");
    await expectRecordBody(page);
    await recordBarButton(page, "end").click();
    await expect(recordBar(page)).toHaveAttribute("data-record-footer", "confirm");
    await recordBarButton(page, "next").click();
    await expect
      .poll(async () => {
        const now = await page.evaluate(() => window.infinitary.tasks.board());
        return now.tasks.find((task) => task.id === "blocker")?.status;
      })
      .toBe("dropped");
    if ((await recordCard(page).count()) > 0) await hideRecord(page).click();
    await expect(waiterRow.locator("[data-now-word]")).toHaveCount(0);
  } finally {
    await app.close();
  }
});
