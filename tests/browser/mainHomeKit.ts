import type { Card, CardAction } from "@shared/cards";
import type { MainSessionEntry, MainSessionSummary } from "@shared/mainSession";
import type { TaskBoard } from "@shared/tasks";
import { page } from "vitest/browser";
import { type FakeBridge, fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";

/**
 * A home with a general conversation and one project's, whose conversation
 * holds a handover, a waiting card and a result. The core's answers are
 * stand-ins typed by the published contract.
 */

export const TITLE = "Pick the harbour";
export const SOUTH: CardAction = { id: "south", label: "South harbour", default: true };
export const PROJECT = "repo-web";
const at = Date.now() - 60_000;

const GENERAL: MainSessionSummary = { id: "general", state: "idle", unread: 0, takesCards: true };
export const WEBSITE: MainSessionSummary = {
  id: PROJECT,
  name: "website",
  state: "idle",
  unread: 2,
  takesCards: true,
};

export async function home(): Promise<{ bridge: FakeBridge; card: Card }> {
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

export const tab = (name: RegExp) => page.getByRole("tab", { name });
export const homeAt = () =>
  document.querySelector("[data-main-home]")?.getAttribute("data-main-home");
export const talk = () => document.querySelector<HTMLElement>("[data-home-talk]");
