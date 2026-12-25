import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { hostEnv } from "../../src/core/hostEnv";
import { scratchDir } from "../helpers/scratchDirs";
import { bodyIn } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_USAGE } from "./mockProvider";
import { promptInput } from "./prompt";
import {
  ASK_GENERAL,
  CAUSE_CARD,
  CAUSE_TITLE,
  DOUBLE_CHARGE,
  OFFERED_NAME,
  type OwnSessionReads,
  ownSessions,
  REFUNDS,
  SEND_IT,
  SENT_REPLY,
} from "./scenarios/ownSessions";
import { clickInBody } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * The captain's own sessions (docs/main-sessions.md), on the real core: the
 * repositories under one folder are added from the New session dialog, a
 * session holds three of them, and one conversation there talks, hands work
 * over, holds the crewmate's card and its reply, and counts its tokens.
 * Failure: a repository is not found or not added, the session does not hold
 * what was ticked, the card lands in another conversation, an archived
 * session loses something, or today's tokens never show.
 */
const NAME = "Checkout issues";
const HELD = ["shop-admin", "shop-api", "shop-web"];

function repository(folder: string, name: string): void {
  const path = join(folder, name);
  mkdirSync(path, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", path, ...args], { env: hostEnv(), stdio: "pipe" });
  git("init", "--quiet", "--initial-branch=main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  git("commit", "--quiet", "--allow-empty", "-m", "init");
}

let launched: LaunchedApp;
let read: OwnSessionReads;
let folder: string;
test.beforeEach(async () => {
  folder = scratchDir("infinitary-own-sessions-");
  for (const name of [...HELD, "infra"]) repository(folder, name);
  read = { sessions: [] };
  launched = await launchApp({
    withMockProvider: true,
    mainSessions: true,
    scenarios: [ownSessions(read)],
  });
});
test.afterEach(async () => launched.close());

test("a session over three repositories talks, hands over, holds its card, and counts its tokens", async () => {
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1440, height: 900 });
  const dialog = page.locator("[data-session-dialog]");
  const head = page.locator("[data-home-head]");
  const talk = page.locator("[data-home-talk]");
  const board = bodyIn(page.locator("[data-home-board]"));
  await app.evaluate(({ dialog: native }, chosen) => {
    native.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [chosen],
    })) as typeof native.showOpenDialog;
  }, folder);

  // Section: the folder's repositories are found, and the three ticked ones are added.
  await pressKey(page.locator("[data-home-new]"), "Enter");
  await expect(dialog.locator("[data-session-name]")).toBeFocused();
  await dialog.locator("[data-session-name]").fill(NAME);
  await pressKey(dialog.locator("[data-session-folder]"), "Enter");
  const found = dialog.locator("[data-session-found] [data-pick]");
  await expect(found).toHaveCount(4);
  for (const name of HELD)
    await dialog.locator(`[data-session-found] [data-pick-row="${name}"] [data-pick]`).check();
  await pressKey(dialog.locator("[data-session-add-found]"), "Enter");
  await expect(dialog.locator("[data-picked]")).toHaveCount(3, { timeout: 30_000 });
  await expect(dialog.locator('[data-pick-row="infra"]')).toHaveCount(0);

  // Section: the session opens with its three repositories, and its conversation has the message box.
  await pressKey(dialog.locator("[data-session-start]"), "Enter");
  await expect(dialog).toHaveCount(0);
  await expect(head.getByRole("heading", { name: NAME })).toBeVisible();
  await expect(head.locator("[data-home-repo]")).toHaveText(HELD);
  await expect(promptInput(page)).toHaveAttribute(
    "placeholder",
    m.mainSessionMessageAbout({ name: NAME }),
  );

  // Section: a question is answered, and agreed work goes to the crew in the repository it names.
  await promptInput(page).fill(DOUBLE_CHARGE);
  await promptInput(page).press("Enter");
  await expect(
    talk.locator("[data-home-reply]").getByText("shop-web", { exact: true }),
  ).toBeVisible();
  for (const name of HELD) expect(read.sessions.join("\n")).toContain(name);
  await promptInput(page).fill(SEND_IT);
  await promptInput(page).press("Enter");
  const handover = talk.locator("[data-home-handover]");
  await expect(handover).toContainText(m.mainSessionHandedOver());
  await expect(handover).toContainText(CAUSE_TITLE);
  await expect(handover.locator("[data-home-task]")).toContainText("shop-api");
  await expect(talk.getByText(SENT_REPLY)).toBeVisible();
  await expect(board.locator("[data-board-repo]")).toHaveText(["shop-api"]);

  // Section: the crewmate's card stands in this conversation, counted, and a reply is answered here.
  const card = talk.locator("[data-home-card]");
  await expect(card).toContainText(CAUSE_CARD, { timeout: 60_000 });
  await expect(card).toHaveAttribute("data-home-waits", "");
  const row = page.getByRole("tab", { name: new RegExp(NAME) });
  await expect(row.locator('[data-home-count="waiting"]')).toHaveText("1");
  await pressKey(card.getByRole("button", { name: m.mainSessionReply() }), "Enter");
  await promptInput(page).fill(REFUNDS);
  await promptInput(page).press("Enter");
  await expect(talk.locator("[data-home-about]")).toContainText(CAUSE_CARD);
  await expect(talk.locator("[data-home-reply]").getByText("shop-admin").first()).toBeVisible();

  // Section: today's tokens are the ledger's, this chat apart from its crew.
  const [today] = await page.evaluate(
    async (id) => (await window.infinitary.mainSessions.usage(id)).days.slice(-1),
    (await head.getAttribute("data-home-head")) ?? "",
  );
  expect(today?.chat).toBeGreaterThan(MOCK_USAGE.total_tokens);
  expect(today?.crew).toBeGreaterThan(0);
  await pressKey(page.locator("[data-home-tokens]"), "Enter");
  const tokens = page.locator("[data-home-tokens-panel]");
  await expect(tokens.locator("[data-home-day]")).toHaveCount(7);
  await expect(tokens.locator('[data-part="chat"]')).toContainText(m.mainSessionUsageChat());
  await page.keyboard.press("Escape");
  await expect(tokens).toHaveCount(0);

  // Section: General holds no repository, and offers a session when it is asked about code.
  await page.getByRole("tab", { name: /General/ }).click();
  await expect(card).toHaveCount(0);
  await expect(board.locator("[data-board-tile]")).toHaveCount(0);
  await clickInBody(board.locator('[data-board-scope="all"]'));
  await expect(board.locator("[data-board-tile]")).toHaveCount(1);
  await promptInput(page).fill(ASK_GENERAL);
  await promptInput(page).press("Enter");
  await pressKey(talk.locator("[data-home-offer]").getByRole("button"), "Enter");
  await expect(dialog.locator("[data-session-name]")).toHaveValue(OFFERED_NAME);
  await expect(dialog.locator("[data-picked]")).toHaveCount(1);
  // The folder's repository that is not in the app yet comes before those that are.
  await pressKey(dialog.locator("[data-session-folder]"), "Enter");
  await expect(dialog.locator("[data-session-found] [data-pick-row]")).toHaveCount(4);
  await expect(dialog.locator("[data-session-found] [data-pick-row]").first()).toContainText(
    "infra",
  );
  await expect(dialog.locator('[data-pick-row="infra"] [data-pick]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog.locator("[data-session-found]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Section: archiving puts the session away with its card still counted, and bringing it back loses nothing.
  await row.click();
  await pressKey(head.locator("[data-home-menu] button").first(), "Enter");
  await page.getByRole("menuitem", { name: m.mainSessionArchive() }).click();
  await expect(row).toHaveCount(0);
  const archived = page.locator("[data-home-archived]");
  await expect(archived.locator("[data-home-count]")).toHaveText("1");
  await pressKey(archived, "Enter");
  await row.click();
  await expect(card).toContainText(CAUSE_CARD);
  await pressKey(head.locator("[data-home-bring-back]"), "Enter");
  await expect(head.locator("[data-home-bring-back]")).toHaveCount(0);
  await expect(talk.getByText(DOUBLE_CHARGE)).toBeAttached();
  await expect(head.locator("[data-home-repo]")).toHaveText(HELD);

  // Section: a narrow window has the board one press away, in the conversation's place.
  await resizeWindow(app, page, { width: 960, height: 640 });
  await expect(page.locator("[data-home-board]")).toHaveCount(0);
  await pressKey(head.locator('[data-home-view="board"]'), "Enter");
  await expect(board.locator("[data-board-tile]")).toHaveCount(1);
  await expect(talk).toHaveCount(0);
  await expect(head.locator('[data-home-view="chat"] [data-home-count]')).toHaveText("1");
  await pressKey(head.locator('[data-home-view="chat"]'), "Enter");
  await expect(card).toContainText(CAUSE_CARD);
});
