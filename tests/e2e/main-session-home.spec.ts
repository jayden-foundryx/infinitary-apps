import { expect, test } from "@playwright/test";
import { bodyIn } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { recordBar } from "./rails";
import {
  DISCUSS_PROMPT,
  DISCUSS_REPLY,
  HANDED_REPLY,
  HANDOVER_GOAL,
  HANDOVER_TITLE,
  mainSession,
  RESULT_REPLY,
  TABLE_HEADINGS,
} from "./scenarios/mainSession";
import { pressKey } from "./windowKeys";

/**
 * The desktop home is the main session's conversation with the board beside
 * it (docs/renderer.md, "The home screen"), on the real core: a message is
 * answered in prose, work it hands over becomes a task the board shows, the
 * task opens over the conversation and Escape gives the conversation back,
 * and the result returns to it.
 * Failure: a message goes to the first mate instead, the handed-over task or
 * its result never reaches the conversation, a long line has to be scrolled
 * sideways to be read, or the home is lost behind it.
 */
const ASK = `${SPAWN_PROMPT_MARKER} ${HANDOVER_TITLE}`;

let launched: LaunchedApp;
test.beforeEach(async () => {
  launched = await launchApp({
    withMockProvider: true,
    mainSessions: true,
    scenarios: [mainSession(ASK)],
  });
});
test.afterEach(async () => launched.close());

test("talking work through, handing it over, and hearing back, all on the home", async () => {
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1440, height: 860 });
  const home = page.locator("[data-main-home]");
  const talk = page.locator("[data-home-talk]");
  const board = bodyIn(page.locator("[data-home-board]"));

  // Section: it opens on the conversation with the board beside it, and no crew around a character.
  await expect(home).toHaveAttribute("data-main-home", "front");
  await expect(board.locator('[data-board-scope="session"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(board.locator('[data-board-empty="working"]')).toBeAttached();
  await expect(page.getByRole("tab", { name: /General/ })).toHaveAttribute("aria-selected", "true");

  // Section: a question is answered in the conversation, as prose.
  await promptInput(page).fill(DISCUSS_PROMPT);
  await promptInput(page).press("Enter");
  await expect(talk.locator("[data-home-you]")).toContainText(DISCUSS_PROMPT);
  await expect(talk.locator('[data-home-reply="written"] li')).toHaveCount(2);
  await expect(talk.locator("strong").first()).toHaveText("Titles only.");
  expect(DISCUSS_REPLY).toContain("**Titles only.**");
  // A table stands as one, its headings over its rows.
  const table = talk.locator("[data-home-prose] table");
  await expect(table.getByRole("columnheader")).toHaveText(TABLE_HEADINGS);
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(talk).not.toContainText("|---|");
  // Every line wraps, code too: nothing in the conversation scrolls sideways.
  const code = talk.locator("[data-home-prose] pre");
  await expect(code).toHaveCount(1);
  for (const part of [talk, code, table.locator("..")])
    expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  // Section: agreed work is handed over, and its task stands in the conversation and on the board.
  await promptInput(page).fill(ASK);
  await promptInput(page).press("Enter");
  const handover = talk.locator("[data-home-handover]");
  await expect(handover).toContainText(HANDOVER_TITLE);
  await expect(handover).toContainText(HANDOVER_GOAL);
  await expect(talk.getByText(HANDED_REPLY)).toBeVisible();
  const task = handover.locator("[data-home-task]");
  await expect(task).toHaveCount(1);
  await expect(board.getByText(HANDOVER_TITLE).first()).toBeVisible();

  // Section: the task opens over the home by its key, by keyboard, and Escape gives the conversation back.
  await pressKey(task.getByRole("link").first(), "Enter");
  await expect(home).toHaveAttribute("data-main-home", "behind");
  await recordBar(page).locator("[data-record-close-done]").click();
  await recordBar(page).locator("[data-record-close-done-confirm]").click();
  await expect(recordBar(page).locator("[data-record-close-done]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(home).toHaveAttribute("data-main-home", "front");

  // Section: the closed task's result comes back to the same conversation.
  await expect(talk.locator("[data-home-result]")).toContainText(HANDOVER_TITLE);
  await expect(talk.getByText(RESULT_REPLY)).toBeVisible();

  // Section: a narrow window keeps the conversation and gives up the board.
  await resizeWindow(app, page, { width: 960, height: 640 });
  await expect(page.locator("[data-home-board]")).toHaveCount(0);
  await expect(talk.getByText(RESULT_REPLY)).toBeInViewport();
});
