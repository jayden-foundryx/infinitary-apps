import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { openSize, openWindow } from "./window";

// INF-1292, from the project-focus journey: the row opens under the pointer
// that pressed the pill, and the pill it lands on lit its project with no
// movement, dimming the rest. INF-1294: the click leaves focus in the message
// box, out of the row's own reach, so the window's Escape is what folds it.

const PROJECTS = [
  { repoId: "repo-inf", name: "infinitary", key: "INF" },
  { repoId: "repo-web", name: "website", key: "WEB" },
  { repoId: "repo-lab", name: "quota-lab", key: "LAB" },
];

/** Four finished crewmates across three projects, each kept on the stage. */
const WORK = [
  { id: "inf-1", title: "Fix the Linux window buttons", repoId: "repo-inf" },
  { id: "inf-2", title: "Add the retry probe", repoId: "repo-inf" },
  { id: "web-1", title: "Refresh the pricing page", repoId: "repo-web" },
  { id: "lab-1", title: "Read the quota ledger again", repoId: "repo-lab" },
];

/** The tasks that wait on the captain: one in infinitary, one in quota-lab. */
const WAITS_ON = ["inf-1", "lab-1"];

function part(selector: string) {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`The window drew no ${selector}`);
  return page.elementLocator(element);
}

test("a still click opens the row, reports the pill it slid under, and Esc folds it", async () => {
  const home = subscribed(await seededHome({ projects: PROJECTS, work: WORK, waitsOn: WAITS_ON }));
  const bridge = fakeBridge(home);
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);
  const board = home["inf:tasks:board"];
  if (!board || typeof board === "function") throw new Error("The seeded home read no board");
  // The crew's work, and a task for each step that waits on the captain.
  expect(board.tasks).toHaveLength(WORK.length + WAITS_ON.length);
  bridge.push("inf:tasks", board);
  const entered: string[] = [];
  const noteEntered = (event: PointerEvent) => {
    const pill = (event.target as Element).closest("[data-project-focus-option]");
    if (pill) entered.push(pill.getAttribute("data-project-focus-option") ?? "");
  };
  window.addEventListener("pointerover", noteEntered, true);
  try {
    // Section: a click with the pointer held still opens the row.
    await userEvent.click(part("[data-project-focus-pill]"));
    await expect.poll(() => document.querySelector("[data-project-focus-row]")).not.toBeNull();
    await expect.element(part("[data-project-focus-row]")).toBeVisible();
    // The row's pills glide out under the still pointer, and the browser
    // reports a project's pill entered, as the reporter's did.
    await expect.poll(() => entered.some((key) => key !== "all")).toBe(true);

    // Section: Esc folds the row the pointer opened, from the message box that kept focus.
    expect(document.activeElement).toBe(messageBox());
    await userEvent.keyboard("{Escape}");
    await expect
      .poll(() =>
        document.querySelector("[data-project-focus]")?.getAttribute("data-project-focus"),
      )
      .toBe("closed");
    expect(document.querySelector("[data-project-focus-row]")).toBeNull();
    expect(document.activeElement).toBe(messageBox());
  } finally {
    window.removeEventListener("pointerover", noteEntered, true);
  }
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
