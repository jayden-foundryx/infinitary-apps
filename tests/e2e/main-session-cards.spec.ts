import { expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import {
  ANSWER_REPLY,
  ASK_WHY,
  type CardWords,
  CREW_ANSWER,
  DECIDED,
  DECIDED_NOTE,
  LANTERN_CARD,
  LANTERN_WORK,
  mainSessionCards,
  PASSED_REPLY,
  STRANGER,
  WHY_REPLY,
} from "./scenarios/mainSessionCards";
import { cardReply, shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * A crewmate's card is talked through with the main session
 * (docs/main-sessions.md, "Cards"), on the real core: the card stands in the
 * conversation, a reply on it is answered there and not by the crewmate, the
 * decision goes on to the crewmate in the captain's words with the session's
 * note apart, and the crewmate's answer comes back to the conversation.
 * Failure: a reply reaches the card's author on its own, a stranger's words
 * on the card reach the session outside the data fence, the captain's words
 * change on the way, or the answer never comes back.
 */
const ASK = `${SPAWN_PROMPT_MARKER} ${LANTERN_WORK}`;

let launched: LaunchedApp;
let read: CardWords;
test.beforeEach(async () => {
  read = { session: [], crewmate: [] };
  launched = await launchApp({
    withMockProvider: true,
    mainSessions: true,
    scenarios: [mainSessionCards(ASK, read)],
  });
});
test.afterEach(async () => launched.close());

test("a card is answered in the conversation, and the decision goes on and comes back", async () => {
  const { app, page } = launched;
  await resizeWindow(app, page, { width: 1440, height: 860 });
  const talk = page.locator("[data-home-talk]");
  const card = talk.locator("[data-home-card]");
  const about = page.locator("[data-voice-input-about]");

  // Section: the crewmate's card stands in the conversation the work was handed over from.
  await promptInput(page).fill(ASK);
  await promptInput(page).press("Enter");
  await expect(card).toHaveCount(1, { timeout: 60_000 });
  await expect(card).toContainText(LANTERN_CARD);
  await page.screenshot({ path: test.info().outputPath("card.png") });

  // Section: Chat, by keyboard, aims the message box at the card, and Escape keeps the words.
  await pressKey(card.getByRole("button", { name: m.mainSessionReply() }), "Enter");
  await expect(about).toContainText(LANTERN_CARD);
  await expect(promptInput(page)).toBeFocused();
  await promptInput(page).fill(ASK_WHY);
  await page.keyboard.press("Escape");
  await expect(about).toHaveCount(0);
  await expect(promptInput(page)).toHaveValue(ASK_WHY);
  await pressKey(card.getByRole("button", { name: m.mainSessionReply() }), "Enter");
  await expect(about).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("about.png") });

  // Section: the main session answers, reading the card's words as data; the crewmate hears nothing.
  await pressKey(promptInput(page), "Enter");
  await expect(talk.getByText(WHY_REPLY)).toBeVisible({ timeout: 30_000 });
  await expect(talk.locator("[data-home-about]")).toContainText(LANTERN_CARD);
  expect(read.session).toHaveLength(1);
  const heard = read.session[0] ?? "";
  expect(heard.indexOf(STRANGER)).toBeGreaterThan(heard.indexOf("[[card-data fence="));
  expect(heard.indexOf(STRANGER)).toBeLessThan(heard.lastIndexOf("[[/card-data fence="));
  expect(read.crewmate).toEqual([]);

  // Section: a reply on the opened card goes there too, and the window goes with it.
  await page.locator("[data-home-about]").first().click();
  await expect(shownCard(page, LANTERN_CARD)).toBeVisible();
  await cardReply(page).field.fill(DECIDED);
  await cardReply(page).field.press("Enter");
  await expect(page.locator("[data-main-home]")).toHaveAttribute("data-main-home", "front");
  await expect(talk.getByText(PASSED_REPLY)).toBeVisible({ timeout: 30_000 });

  // Section: the crewmate read the captain's words, then the session's note, and its answer came back.
  await expect(talk.getByText(ANSWER_REPLY)).toBeVisible({ timeout: 30_000 });
  expect(read.crewmate).toHaveLength(1);
  const passed = read.crewmate[0] ?? "";
  expect(passed.indexOf(DECIDED)).toBeGreaterThan(-1);
  expect(passed.indexOf(DECIDED)).toBeLessThan(passed.indexOf(DECIDED_NOTE));
  const mark = talk.locator("[data-home-passed]");
  await expect(mark).toHaveAttribute("data-home-passed", "answered");
  await expect(mark).toContainText(m.mainSessionPassedCrewmate());
  await expect(mark).toContainText(DECIDED_NOTE);
  await page.screenshot({ path: test.info().outputPath("answered.png") });

  // Section: the card still waits for the captain's own press, and holds the exchange.
  await expect(card).toHaveCount(1);
  await page.locator("[data-home-about]").first().click();
  await expect(shownCard(page, LANTERN_CARD)).toBeVisible();
  await expect(page.getByText(CREW_ANSWER)).toBeVisible();
});
