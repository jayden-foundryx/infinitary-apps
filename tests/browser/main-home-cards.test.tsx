import type { MainSessionEntry } from "@shared/mainSession";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { home, homeAt, PROJECT, TITLE, tab, WEBSITE } from "./mainHomeKit";
import { messageBox } from "./prompt";
import { shownEntry } from "./stack";
import { openWindow } from "./window";

/**
 * Writing about a card from the main sessions' home (docs/renderer.md, "The
 * home screen"): what the window sends, to whom, and what it draws of it.
 */
test("Reply on a card writes to its main session about it, from the box and from the opened card, and says what was passed on", async () => {
  const { bridge, card } = await home();
  bridge.answer("inf:main-sessions:card-reply", { ok: true, session: PROJECT });
  bridge.answer("inf:main-sessions:send", { ok: true });
  await page.viewport(1440, 860);
  await openWindow(bridge);
  await userEvent.click(tab(/website/));
  const chat = page.getByRole("button", { name: /^Reply/ });
  const about = () => document.querySelector("[data-voice-input-about]")?.textContent ?? null;
  const replies = () => bridge.requests("inf:main-sessions:card-reply").map(([asked]) => asked);

  // Section: Reply aims the message box at the card, and Escape drops the card and keeps the words.
  await userEvent.click(chat);
  await expect.poll(about).toContain(TITLE);
  await expect.poll(() => document.activeElement === messageBox()).toBe(true);
  await userEvent.keyboard("Why south?{Escape}");
  await expect.poll(about).toBeNull();
  expect(messageBox()?.value).toBe("Why south?");

  // Section: sent about the card, the words go to its main session and to nobody else.
  await userEvent.click(chat);
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => replies().length).toBe(1);
  expect(replies()[0]).toMatchObject({ cardId: card.id, text: "Why south?" });
  await expect.poll(about).toBeNull();
  expect(bridge.requests("inf:main-sessions:send")).toHaveLength(0);

  // Section: a message about a card names it, and says to whom it went on and whether it was answered.
  const passed = (state: "waiting" | "answered"): MainSessionEntry => ({
    id: "e10",
    at: Date.now(),
    type: "captain",
    text: "Why south?",
    about: { cardId: card.id, title: TITLE },
    passed: [
      {
        cardId: card.id,
        title: TITLE,
        line: 1,
        at: Date.now(),
        to: "crewmate",
        state,
        note: "They like piers.",
      },
    ],
  });
  bridge.push("inf:main-sessions", { summary: WEBSITE, entries: [passed("waiting")] });
  const mark = () => document.querySelector("[data-home-passed]");
  await expect.poll(() => mark()?.getAttribute("data-home-passed")).toBe("waiting");
  expect(mark()?.textContent).toContain("They like piers.");
  bridge.push("inf:main-sessions", { summary: WEBSITE, entries: [passed("answered")] });
  await expect.poll(() => mark()?.getAttribute("data-home-passed")).toBe("answered");

  // Section: its card's name opens the card, whose own field writes there too and brings the chat back.
  await userEvent.click(page.getByRole("button", { name: `Replying to: ${TITLE}` }));
  await expect.poll(() => shownEntry()?.textContent).toContain(TITLE);
  const field = shownEntry()?.querySelector<HTMLTextAreaElement>("[data-card-reply] textarea");
  field?.focus();
  await userEvent.keyboard("South it is{Enter}");
  await expect.poll(() => replies().length).toBe(2);
  expect(replies()[1]).toMatchObject({ cardId: card.id, text: "South it is" });
  await expect.poll(homeAt).toBe("front");
  expect(bridge.requests("inf:cards:reply")).toHaveLength(0);
});
