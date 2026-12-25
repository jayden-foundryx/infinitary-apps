import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import type { NowGroup } from "../../src/shared/nowPanel";
import type { PlanItem } from "../../src/shared/taskPlan";
import {
  type TaskStatusInput,
  taskStatusLabel,
  taskStatusOf,
} from "../../src/shared/taskPresentation";
import { BOARD_RECENT_MS } from "../../src/shared/tasks";
import { nextFrame } from "./crew";
import { type CrewRouting, crewRoster } from "./crewRoster";
import { launchApp } from "./launch";
import { expectClearOf, type Point, slidePointer } from "./layout";
import {
  expandDock,
  expectRecordBody,
  hideRecord,
  nowFrame,
  nowRow,
  openGroup,
  POINT_SUMMARY,
  recordCard,
  restOnRow,
  rowAtRest,
  rowSummary,
  shownTaskFacts,
  taskFact,
} from "./rails";
import { clickInBody } from "./stack";
import { focusOn } from "./windowKeys";

/** The crewmate's summary and task record share the task's facts.
 * Pointer and keyboard journeys protect access; stage-clock easing and
 * placement arithmetic belong in their focused tests. */

/**
 * Every crewmate fixes a bug the finished basis task reproduced, served at
 * medium as asked.
 */
const ROUTING = {
  shape: { kind: "fix", basis: "hover-crew-basis", basis_verified: true },
  rule: "R6",
  asked: "medium",
  served: "medium",
} satisfies CrewRouting;

const CHANGE = { prNumber: 612, ci: "pending", startedAgo: 15 * 60_000 } as const;

/** The second crewmate's plan, sent with its note (FI3-734): two done, one current, one next. */
const PLAN: PlanItem[] = [
  { label: "Reproduce the failure locally", short: "Reproduce", state: "done" },
  { label: "Find the cause", short: "Find cause", state: "done" },
  { label: "Fix it and add a regression test", short: "Fix + test", state: "current" },
  { label: "Open the pull request and get the checks green", short: "Pull request", state: "next" },
];

const roster = (count: number) =>
  crewRoster(count, {
    idPrefix: "hover-crew",
    title: (index) => `Hover example ${index + 1}`,
    note: (index) => `Checked example ${index + 1}.`,
    routing: () => ROUTING,
    change: (index) => (index === 1 ? CHANGE : undefined),
    plan: (index) => (index === 1 ? PLAN : undefined),
  });

/**
 * INF-2528, the captain's direction B: the preview's status keeps the
 * Tasks dot's own short words; every wait's wording is the task card's.
 */
function stateOf(task: TaskStatusInput): string {
  return taskStatusLabel(taskStatusOf(task));
}

/** A task that waits for the captain's Start, seeded beside the crew. */
function seedBacklog(userDataDir: string, id: string, title: string): void {
  const db = openDatabase(userDataDir);
  try {
    seedTask(new TaskService({ db, strict: true }), {
      id,
      title,
      status: "queued",
      startPolicy: "on-request",
    });
  } finally {
    db.close();
  }
}

const DAY = 24 * 60 * 60 * 1000;

/** Done eight days ago: the board no longer lists it, and the filter finds it in earlier work. */
function seedEarlier(userDataDir: string, id: string, title: string): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true, now: () => Date.now() - 8 * DAY });
    tasks.create({ id, title, prompt: "p", repoId: null });
    tasks.close(id, { status: "done", reason: "settled", actor: "host" });
  } finally {
    db.close();
  }
}

test("resting on a backlog, an idle or a done Tasks row opens the same summary beside the row", async () => {
  const fixture = await roster(2);
  seedBacklog(fixture.userDataDir, "hover-backlog", "Backlog example");
  seedEarlier(fixture.userDataDir, "hover-earlier", "Reconcile walrus answers");
  const app = await launchApp({ ...fixture, withMockProvider: true });
  try {
    const { page } = app;
    mkdirSync(test.info().outputPath("row-hover"), { recursive: true });
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const byId = (id: string) => {
      const task = board.tasks.find((row) => row.id === id);
      if (!task) throw new Error(`The seeded task ${id} is missing`);
      return task;
    };
    const idle = byId("hover-crew-1");
    const backlog = byId("hover-backlog");
    const done = byId("hover-crew-basis");
    await expandDock(page, "now");
    // The backlog and done are collapsed to their counts until opened.
    const collapsed: NowGroup[] = ["backlog", "landed"];
    for (const group of collapsed) await openGroup(page, group);
    for (const task of [idle, backlog, done]) await expect(nowRow(page, task.key)).toBeVisible();

    await test.step("resting on the idle row opens its summary beside it", async () => {
      await restOnRow(page, idle.key);
      await expect(rowSummary(page)).toHaveAttribute(POINT_SUMMARY, idle.id);
      const summary = rowSummary(page).locator("[data-crew-summary]");
      await expect(summary).toHaveAttribute("data-crew-summary", idle.id);
      await expect(taskFact(summary, "now")).toHaveText("Checked example 2.");
      // INF-2528: the reasoning and its footnote are the task card's alone.
      await expect(taskFact(summary, "reasoning")).toHaveCount(0);
      await expect(taskFact(summary, "reason")).toHaveCount(0);
      await expect
        .poll(async () => (await shownTaskFacts(summary)).map(([id]) => id))
        .toContain("project");
      // Read once it has settled: the summary slides in from the row.
      await expectClearOf(
        page,
        rowSummary(page).locator("[data-crew-summary]"),
        nowRow(page, idle.key),
        page.locator("[data-prompt-dock]"),
      );
      await page.screenshot({ path: test.info().outputPath("row-hover/idle-row.png") });
    });

    await test.step("a backlog row and a done row each open theirs", async () => {
      for (const task of [backlog, done]) {
        await restOnRow(page, task.key);
        await expect(rowSummary(page)).toHaveAttribute(POINT_SUMMARY, task.id);
        const summary = rowSummary(page).locator("[data-crew-summary]");
        await expect(summary.locator("[data-crew-summary-key]")).toHaveText(task.key);
        await expect(taskFact(summary, "status")).toHaveText(stateOf(task));
        await expect(taskFact(summary, "task")).toHaveText(task.title);
        // Read once it has settled: the summary moves over from the row before.
        await expectClearOf(
          page,
          rowSummary(page).locator("[data-crew-summary]"),
          nowRow(page, task.key),
          page.locator("[data-prompt-dock]"),
        );
        await page.screenshot({
          path: test
            .info()
            .outputPath(`row-hover/${task.id === backlog.id ? "backlog" : "done"}-row.png`),
        });
      }
    });

    await test.step("a row the filter finds in earlier work opens its summary too", async () => {
      expect(BOARD_RECENT_MS).toBeLessThan(8 * DAY);
      const earlier = await page.evaluate(() => window.infinitary.tasks.detail("hover-earlier"));
      await page
        .locator('[data-side-panel="now"]')
        .getByRole("button", { name: "Search tasks" })
        .click();
      const query = nowFrame(page).locator("[data-now-query]");
      await query.fill("walrus");
      await expect(nowRow(page, earlier.key)).toHaveCount(1);
      await restOnRow(page, earlier.key);
      await expect(rowSummary(page)).toHaveAttribute(POINT_SUMMARY, earlier.id);
      const summary = rowSummary(page).locator("[data-crew-summary]");
      await expect(summary.locator("[data-crew-summary-key]")).toHaveText(earlier.key);
      await expect(taskFact(summary, "task")).toHaveText(earlier.title);
      await expectClearOf(
        page,
        rowSummary(page).locator("[data-crew-summary]"),
        nowRow(page, earlier.key),
        page.locator("[data-prompt-dock]"),
      );
      await page.screenshot({ path: test.info().outputPath("row-hover/earlier-row.png") });
      await query.fill("");
      await expect(nowRow(page, earlier.key)).toHaveCount(0);
    });

    await test.step("leaving the row closes it", async () => {
      // Rest on a row first: the list that just changed under the pointer
      // may have opened whichever row slid under it.
      await restOnRow(page, idle.key);
      await expect(rowSummary(page)).toHaveAttribute(POINT_SUMMARY, idle.id);
      await page.mouse.move(4, 400);
      await expect(rowSummary(page)).toHaveCount(0);
    });

    await test.step("Esc closes it until the pointer leaves that row", async () => {
      await restOnRow(page, backlog.key);
      await expect(rowSummary(page)).toHaveAttribute(POINT_SUMMARY, backlog.id);
      await page.keyboard.press("Escape");
      await expect(rowSummary(page)).toHaveCount(0);
      const box = await nowRow(page, backlog.key).boundingBox();
      if (!box) throw new Error("The backlog row is not on screen");
      await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2);
      await nextFrame(page);
      await expect(rowSummary(page)).toHaveCount(0);
    });

    await test.step("a press closes it and still opens the task's record, where the row summary reads over it", async () => {
      await restOnRow(page, idle.key);
      await expect(rowSummary(page)).toHaveAttribute(POINT_SUMMARY, idle.id);
      const row = nowRow(page, idle.key);
      await focusOn(row);
      // The row dismisses its summary on pointerdown, before its click opens the record.
      await row.dispatchEvent("pointerdown");
      await expect(rowSummary(page)).toHaveCount(0);
      await clickInBody(row);
      await expect(recordCard(page)).toHaveAttribute("data-task-record", idle.id);
      await expect(rowSummary(page)).toHaveCount(0);
      await restOnRow(page, done.key);
      await expect(rowSummary(page)).toHaveAttribute(POINT_SUMMARY, done.id);
      await expect(rowSummary(page).locator("[data-crew-summary]")).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath("row-hover/over-record.png") });
      // Esc closes the summary over the record, not the record under it -
      // with the keyboard in the window itself, where Esc also hides a record.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("Escape");
      await expect(rowSummary(page)).toHaveCount(0);
      await expect(recordCard(page)).toHaveAttribute("data-task-record", idle.id);
      await page.mouse.move(4, 400);
      await expectRecordBody(page);
      await hideRecord(page).click();
    });
  } finally {
    await app.close();
  }
});

test("sliding into a Tasks row from either side opens its summary", async () => {
  const fixture = await roster(2);
  const app = await launchApp({ ...fixture, withMockProvider: true, gpuBenchmarking: true });
  try {
    const { page } = app;
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const task = board.tasks.find((row) => row.id === "hover-crew-1");
    if (!task) throw new Error("The seeded task hover-crew-1 is missing");
    await expandDock(page, "now");
    await expect(nowRow(page, task.key)).toBeVisible();
    // Only the synthetic mouse from here on: Playwright's leaves the frame
    // believing the pointer is still on the last row it moved to.
    await rowAtRest(page, task.key);
    const [row, panel] = await Promise.all([
      nowRow(page, task.key).boundingBox(),
      page.locator('[data-side-panel="now"]').boundingBox(),
    ]);
    if (!row || !panel) throw new Error("The Tasks row is not on screen");
    const middle = { x: row.x + row.width / 2, y: row.y + row.height / 2 };
    const starts: [string, Point][] = [
      // From the stage, crossing the panel's edge into the row.
      ["left", { x: panel.x - 150, y: middle.y }],
      // From the panel's own edge beyond the row.
      ["right", { x: panel.x + panel.width - 4, y: middle.y }],
    ];
    for (const [side, start] of starts) {
      await test.step(`from the ${side}`, async () => {
        await slidePointer(page, start, start, 1);
        await expect(rowSummary(page)).toHaveCount(0);
        await slidePointer(page, start, middle, 12);
        await expect(rowSummary(page)).toHaveAttribute(POINT_SUMMARY, task.id);
        await page.screenshot({ path: test.info().outputPath(`row-slide/from-${side}.png`) });
      });
    }
  } finally {
    await app.close();
  }
});

/**
 * INF-237 ("hover a task anywhere, highlight it everywhere"): a crewmate on
 * the stage and its Tasks row light each other, by the pointer and by the
 * keyboard, with the stage neither slowed nor paused by a rest on the row.
 */

/**
 * INF-1146 (crew-hover.spec.ts:514 in run 40092988228: a crew target stayed
 * where none was expected): the summary's beat comes due just as the
 * pointer leaves its crewmate, and nothing opens. The beat's timer is held
 * in the page and comes due in the very task that lets the crewmate go,
 * before any later task, so the order the failing run met by chance is the
 * order of every run. The data: two crewmates. The completion signal: the
 * window has let the crewmate go and the held beat has had its turn.
 * Platform and shared resources: none beyond the hermetic launch.
 */
