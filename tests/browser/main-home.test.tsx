import type { Card, CardAction } from "@shared/cards";
import type { MainSessionEntry, MainSessionSummary } from "@shared/mainSession";
import type { TaskBoard } from "@shared/tasks";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { type FakeBridge, fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { shownEntry } from "./stack";
import { openWindow } from "./window";

/**
 * The main sessions' home (docs/renderer.md, "The home screen"): one
 * conversation a project with a general one, the board beside it, and the
 * message box writing to the shown conversation. The core's answers are
 * stand-ins typed by the published contract, so what the window asks and
 * draws is checked and what a main session decides is not.
 */

const TITLE = "Pick the harbour";
const SOUTH: CardAction = { id: "south", label: "South harbour", default: true };
const PROJECT = "repo-web";
const at = Date.now() - 60_000;

const GENERAL: MainSessionSummary = { id: "general", state: "idle", unread: 0 };
const WEBSITE: MainSessionSummary = { id: PROJECT, name: "website", state: "idle", unread: 2 };

async function home(): Promise<{ bridge: FakeBridge; card: Card }> {
  const answers = subscribed(
    await seededHome({
      title: TITLE,
      actions: [SOUTH],
      project: { repoId: PROJECT, name: "website", key: "WEB" },
      work: "Refresh the pricing page",
    }),
  );
  const card = (answers["inf:cards:list"] as Card[]).find((each) => each.title === TITLE) as Card;
  const board = answers["inf:tasks:board"] as TaskBoard;
  const task = board.tasks.find((each) => each.title === "Refresh the pricing page")?.id as string;
  const bridge = fakeBridge(answers);
  const entries: Record<string, MainSessionEntry[]> = {
    general: [],
    [PROJECT]: [
      { id: "e1", at, type: "captain", text: "The pricing page is out of date." },
      {
        id: "e2",
        at,
        type: "reply",
        text: "Two things need settling:\n\n- the **yearly** price\n- the `currency` shown",
      },
      {
        id: "e3",
        at,
        type: "handover",
        handover: {
          id: "h1",
          sessionId: PROJECT,
          kind: "change",
          title: "Refresh the pricing page",
          goal: "The page shows this year's prices.",
          captainWords: "The pricing page is out of date.",
          decisions: [],
          repoIds: [PROJECT],
        },
        taskIds: [task],
      },
      { id: "e4", at, type: "card", cardId: card.id },
      { id: "e5", at, type: "result", taskId: task, outcome: "done" },
    ],
  };
  bridge.answer("inf:main-sessions:list", [GENERAL, WEBSITE]);
  bridge.answer("inf:main-sessions:read", ({ id }) => ({
    entries: entries[id] ?? [],
    hasMore: false,
  }));
  bridge.answer("inf:main-sessions:mark-read", { ok: true });
  bridge.answer("inf:main-sessions:stop", { ok: true });
  bridge.answer("inf:cards:act", {});
  bridge.answer("inf:cards:seen-update", { ok: true });
  return { bridge, card };
}

const tab = (name: RegExp) => page.getByRole("tab", { name });
const homeAt = () => document.querySelector("[data-main-home]")?.getAttribute("data-main-home");
const talk = () => document.querySelector<HTMLElement>("[data-home-talk]");

test("the home shows a project's conversation beside the board, sends to it, and keeps a card's press on its own task", async () => {
  const { bridge, card } = await home();
  await page.viewport(1440, 860);
  await openWindow(bridge);

  // Section: general first, empty, with the board beside it and no card on the stage.
  await expect.element(tab(/General/)).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => talk()?.textContent).toContain("Nothing here yet.");
  await expect.poll(() => document.querySelector("[data-home-board] iframe")).not.toBeNull();
  expect(shownEntry()).toBeNull();
  await expect.element(page.getByRole("button", { name: /1 card waiting/ })).toBeVisible();

  // Section: the waiting card opens over the home, and Escape gives the conversation back.
  await userEvent.click(page.getByRole("button", { name: /1 card waiting/ }));
  await expect.poll(() => shownEntry()?.textContent).toContain(TITLE);
  expect(homeAt()).toBe("behind");
  await userEvent.keyboard("{Escape}");
  await expect.poll(homeAt).toBe("front");
  await expect.element(page.getByRole("button", { name: /1 card waiting/ })).toBeVisible();

  // Section: the switcher says what is unread, and the arrows show the project's conversation.
  await expect.element(tab(/website.*2 new/)).toBeVisible();
  await userEvent.click(tab(/General/));
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(tab(/website/)).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => document.activeElement?.getAttribute("data-home-session")).toBe(PROJECT);
  await expect.poll(() => talk()?.querySelectorAll("li").length).toBe(2);
  expect(talk()?.querySelector("strong")?.textContent).toBe("yearly");
  expect(talk()?.querySelector("code")?.textContent).toBe("currency");
  expect(document.querySelector("[data-home-cards]"), "its own card is not counted").toBeNull();
  await expect
    .poll(() => bridge.requests("inf:main-sessions:mark-read").map(([{ id }]) => id))
    .toContain(PROJECT);

  // Section: a card's choice goes to the card, as it does on the stage.
  await userEvent.click(page.getByRole("button", { name: new RegExp(`^${SOUTH.label}`) }));
  await expect.poll(() => bridge.requests("inf:cards:act").length).toBe(1);
  expect(bridge.requests("inf:cards:act")[0]?.slice(0, 2)).toEqual([card.id, SOUTH.id]);

  // Section: the message box writes to the shown conversation, and a refusal gives the words back.
  bridge.answer("inf:main-sessions:send", { ok: true });
  messageBox()?.focus();
  await userEvent.keyboard("Use this year's prices{Enter}");
  await expect.poll(() => bridge.requests("inf:main-sessions:send").length).toBe(1);
  expect(bridge.requests("inf:main-sessions:send")[0]?.[0]).toMatchObject({
    id: PROJECT,
    text: "Use this year's prices",
  });
  expect(messageBox()?.value).toBe("");
  bridge.answer("inf:main-sessions:send", { ok: false, text: "The project is being moved." });
  await userEvent.keyboard("And the currency{Enter}");
  await expect.poll(() => messageBox()?.value).toBe("And the currency");
  await expect.element(page.getByText("The project is being moved.")).toBeVisible();

  // Section: a reply grows in place, can be stopped, and a pause says why.
  const growing = (text: string, streaming: boolean): MainSessionEntry => ({
    id: "e9",
    at: Date.now(),
    type: "reply",
    text,
    ...(streaming ? { streaming: true } : {}),
  });
  bridge.push("inf:main-sessions", {
    summary: { ...WEBSITE, unread: 0, state: "working" },
    entries: [growing("Settling", true)],
  });
  await expect.poll(() => talk()?.textContent).toContain("Settling");
  await userEvent.click(page.getByRole("button", { name: "Stop", exact: true }));
  expect(bridge.requests("inf:main-sessions:stop")).toEqual([[{ id: PROJECT }]]);
  bridge.push("inf:main-sessions", {
    summary: { ...WEBSITE, unread: 0, state: "paused", why: "No model can answer now." },
    entries: [growing("Settling on yearly.", false)],
  });
  await expect.poll(() => talk()?.textContent).toContain("Settling on yearly.");
  expect(document.querySelectorAll('[data-home-reply="written"]')).toHaveLength(2);
  await expect.element(page.getByText("No model can answer now.")).toBeVisible();

  // Section: a narrow window keeps the conversation and gives up the board.
  await page.viewport(960, 640);
  await expect.poll(() => document.querySelector("[data-home-board]")).toBeNull();
  await expect.element(tab(/website/)).toBeVisible();
});
