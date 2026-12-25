import { expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { bodyIn } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { promptInput } from "./prompt";
import {
  COUNT_COMMAND,
  COUNT_PROMPT,
  COUNTED_REPLY,
  countResults,
  LEFT_REPLY,
  mainSessionApproval,
  WAITING_REPLY,
} from "./scenarios/mainSessionApproval";
import { pressKey } from "./windowKeys";

/**
 * A main session's stopped call is asked on a card in its own conversation
 * (docs/main-sessions.md, "Approvals in the conversation"), on the real core
 * under Ask first: the card shows the exact command, a yes runs it once, the
 * same command asks again, and a no leaves it alone.
 * Failure: the command runs with no answer, the card never reaches the
 * conversation or hides the command, one yes runs it twice, or an answer is
 * lost on its way back to the session.
 */
let launched: LaunchedApp;
test.beforeEach(async () => {
  launched = await launchApp({
    withMockProvider: true,
    mainSessions: true,
    scenarios: [mainSessionApproval()],
  });
});
test.afterEach(async () => launched.close());

test("a stopped command asks in the conversation, runs once on a yes, and stays put on a no", async () => {
  const { page } = launched;
  await page.evaluate(() => window.infinitary.settings.setCrewActions("ask"));
  const talk = page.locator("[data-home-talk]");
  const waiting = talk.locator("[data-home-card]");
  const ask = async () => {
    await promptInput(page).fill(COUNT_PROMPT);
    await promptInput(page).press("Enter");
  };

  // Section: the command is stopped, and its card waits in the conversation with the command whole.
  await ask();
  await expect(talk.getByText(WAITING_REPLY)).toBeVisible({ timeout: 30_000 });
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText(m.mainSessionAskTitleGeneral());
  await expect(bodyIn(waiting).getByText(COUNT_COMMAND)).toBeVisible();
  expect(countResults).toHaveLength(1);
  await page.screenshot({ path: test.info().outputPath("asked.png") });

  // Section: the captain's yes, by keyboard, runs that command once.
  await pressKey(waiting.getByRole("button", { name: m.secretsAllowOnce() }), "Enter");
  await expect(talk.getByText(COUNTED_REPLY)).toBeVisible({ timeout: 30_000 });
  await expect(waiting).toHaveCount(0);
  expect(countResults).toHaveLength(2);
  expect(countResults[1]).toContain("exit 0");
  await page.screenshot({ path: test.info().outputPath("allowed.png") });

  // Section: the same command asks again, and a no leaves it alone.
  await ask();
  await expect(waiting).toHaveCount(1, { timeout: 30_000 });
  await pressKey(waiting.getByRole("button", { name: m.secretsDeny() }), "Enter");
  await expect(talk.getByText(LEFT_REPLY)).toBeVisible({ timeout: 30_000 });
  await expect(waiting).toHaveCount(0);
  expect(countResults).toHaveLength(3);
  await page.screenshot({ path: test.info().outputPath("refused.png") });
});
