import type { MainSessionEntry } from "@shared/mainSession";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { home, homeAt, PROJECT, SOUTH, TITLE, tab, talk, WEBSITE } from "./mainHomeKit";
import { messageBox } from "./prompt";
import { shownEntry } from "./stack";
import { openWindow } from "./window";

/**
 * The main sessions' home (docs/renderer.md, "The home screen"): the
 * captain's sessions with a general one, the board beside the shown one, and
 * the message box writing to it. The core's answers are
 * stand-ins typed by the published contract, so what the window asks and
 * draws is checked and what a main session decides is not.
 */

test("the home shows a session's conversation beside the board, sends to it, and keeps a card's press on its own task", async () => {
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

  // Section: the list says what is unread, and the arrows show the session above General.
  await expect.element(tab(/website.*2 new/)).toBeVisible();
  await userEvent.click(tab(/General/));
  await userEvent.keyboard("{ArrowUp}");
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

  // Section: a narrow window keeps the conversation, and Board, by keyboard too, puts the board in its place.
  await page.viewport(960, 640);
  await expect.poll(() => document.querySelector("[data-home-board]")).toBeNull();
  await expect.element(tab(/website/)).toBeVisible();
  const view = (name: string) => page.getByRole("button", { name, exact: true });
  await expect.element(view("Chat")).toHaveAttribute("aria-pressed", "true");
  (view("Board").element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.querySelector("[data-home-board] iframe")).not.toBeNull();
  expect(talk()).toBeNull();

  // Section: what waits is counted on the one not shown, and a sent message brings the conversation back.
  const waiting = { ...WEBSITE, unread: 0, waiting: 2 };
  bridge.push("inf:main-sessions", { summary: waiting, entries: [] });
  await expect.element(view("Chat, 2 need your answer")).toBeVisible();
  bridge.answer("inf:main-sessions:send", { ok: true });
  messageBox()?.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => talk()).not.toBeNull();
  await expect.element(view("Board, 2 need your answer")).toBeVisible();
});
