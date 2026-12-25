import { expect, it, vi } from "vitest";
import { fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import { kept } from "../../../tests/helpers/crewHarnessGit";
import { mainSessionsOver as mainSessions } from "../../../tests/helpers/mainSessionCards";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { renderWake } from "../orchestrator/wakes";
import { initOverflowDir } from "../overflow";
import { replyInMainSession } from "./message";

/** A captain's words to a main session hold an approved merge as a reply on the card does (docs/main-sessions.md). */

// What the kept merge fixture spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

it("holds an approved merge from the moment the captain writes about its card", async () => {
  initOverflowDir(scratchDir("main-session-cards-"));
  const h = await kept();
  const main = mainSessions(h, []);
  main.sessions.start();
  await tick();
  // The pressed merge card is down while the merge waits, and the crewmate asks something else.
  await h.specs[0]?.onCard?.({
    title: "Which label first?",
    body: "<p>Two labels.</p>",
    actions: [
      { id: "front", label: "Front", default: true },
      { id: "back", label: "Back" },
    ],
  } as never);
  const card = h.supervisor.cards.snapshot().find((each) => each.title === "Which label first?");
  if (!card) throw new Error("no card is up");
  const before = h.authorization()?.guidance?.latest ?? 0;
  expect(
    replyInMainSession(main.sessions, { cardId: card.id, text: "Wait, is this safe?" }, undefined)
      .ok,
  ).toBe(true);
  await tick();
  expect(h.authorization()?.guidance).toMatchObject({ latest: before + 1 });
  expect(h.supervisor.cards.messages(card.id)).toEqual([]);
  const rows = h.inbox.allFor(h.taskId).map((row) => renderWake(row));
  expect([...rows, ...h.crewmate.promptCalls].join("\n")).toContain(
    "That session answers them and passes on what is yours to do",
  );
});
