import { describe, expect, it } from "vitest";
import {
  BOARD_STATUSES,
  type BoardStatus,
  boardReadingOf,
  boardStatusOf,
  waitsOnYou,
} from "./boardStatus";
import { nowGroupOf } from "./nowPanel";
import type { TaskView } from "./tasks";
import type { WorkPosture } from "./workPosture";

/** The board's five statuses, each read from facts a task already holds (./boardStatus.ts). */

function task(overrides: Partial<TaskView> = {}): TaskView {
  return {
    id: "t1",
    key: "SCR-1",
    projectId: "scratch",
    parentId: null,
    kind: "work",
    title: "A task",
    goal: null,
    priority: 2,
    status: "open",
    activity: null,
    closedReason: null,
    startPolicy: "on-request",
    flags: { blocked: false, held: false, needsYou: false, ready: true },
    blockedBy: [],
    blocks: [],
    children: { total: 0, closed: 0 },
    assignee: null,
    model: null,
    tier: null,
    repo: null,
    delivery: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 0,
    updatedAt: 0,
    startedAt: null,
    closedAt: null,
    ...overrides,
  };
}

const started = (workPosture?: WorkPosture, more: Partial<TaskView> = {}) =>
  task({
    status: "active",
    startedAt: 1,
    activity: "idle",
    ...(workPosture ? { workPosture } : {}),
    ...more,
  });

const CASES: [string, TaskView, BoardStatus | null, string][] = [
  ["waits for the captain's Start", task(), "backlog", "Backlog · Starts when you press Start"],
  [
    "starts by itself",
    task({ startPolicy: "when-ready" }),
    "queued",
    "Queued · Starts by itself when ready",
  ],
  [
    "blocked, but starts by itself",
    task({ startPolicy: "when-ready", flags: { ...task().flags, blocked: true } }),
    "queued",
    "Queued · Blocked by another task",
  ],
  ["is starting", started(undefined, { activity: "starting" }), "queued", "Starting"],
  [
    "went back to the backlog",
    started(undefined, { backlogSince: 5 }),
    "backlog",
    "Backlog · Started · its work waits for your Start",
  ],
  ["runs a turn", started({ state: "active", reason: "turn" }), "working", "Working"],
  [
    "runs a background job",
    started({ state: "active", reason: "job" }),
    "working",
    "Working · Background work continues",
  ],
  [
    "runs with no posture read yet",
    started(undefined, { activity: "running" }),
    "working",
    "Working",
  ],
  [
    "is in the first mate's hands",
    task({ firstmate: "handed" }),
    "working",
    "Working · With your first mate",
  ],
  [
    "switches to another model",
    started(
      { state: "idle", reason: "inactive" },
      { modelSwitch: { state: "switching" } as TaskView["modelSwitch"] },
    ),
    "working",
    "Working · Switching model",
  ],
  [
    "waits for its checks",
    started({ state: "active", reason: "checks" }),
    "idle",
    "Idle · Waiting for checks",
  ],
  [
    "waits on another task",
    started({ state: "idle", reason: "dependency" }, { blockedBy: ["SCR-9"] }),
    "idle",
    "Idle · Waiting on SCR-9",
  ],
  [
    "stopped with nothing continuing",
    started({ state: "idle", reason: "inactive" }),
    "idle",
    "Idle · No continuing work",
  ],
  [
    "was interrupted",
    started(undefined, { activity: "interrupted" }),
    "idle",
    "Interrupted · Work was interrupted",
  ],
  [
    "started and waits on a card",
    started({ state: "idle", reason: "captain" }, { waitingCardId: "c" }),
    "idle",
    "Waiting on you · A decision card is ready",
  ],
  [
    "waits on a card before it started",
    task({ waitingCardId: "c" }),
    "idle",
    "Waiting on you · A decision card is ready · Not started yet",
  ],
  [
    "waits for a merge",
    started(undefined, { waitingCardId: "c", waitingCardMerges: true }),
    "idle",
    "Waiting on you · Waiting for your merge",
  ],
  [
    "is done with its card put aside",
    task({ status: "done", startedAt: 1, closedAt: 2, minimizedCardId: "c" }),
    "idle",
    "Waiting on you · A card you put aside",
  ],
  ["is done", task({ status: "done", startedAt: 1, closedAt: 2 }), "landed", "Done"],
  ["is dropped", task({ status: "dropped", closedAt: 2 }), null, "Dropped"],
  ["is an answered question", task({ kind: "question", status: "done" }), null, "Done"],
];

describe("the board's five statuses", () => {
  it.each(CASES)("a task that %s", (_name, row, status, words) => {
    expect(boardStatusOf(row)).toBe(status);
    const { word, reason } = boardReadingOf(row, 0);
    expect(reason ? `${word} · ${reason}` : word).toBe(words);
  });

  it("gives every task the shared grouping lists exactly one status, and no other", () => {
    const postures: (WorkPosture | undefined)[] = [
      undefined,
      ...(["active", "idle", "paused", "unknown"] as const).flatMap((state) =>
        (
          [
            "turn",
            "job",
            "checks",
            "guidance",
            "settlement",
            "timed-wait",
            "captain",
            "inactive",
            "access",
            "dependency",
            "unobserved",
          ] as const
        ).map((reason) => ({ state, reason })),
      ),
    ];
    const activities = [null, "starting", "running", "idle", "interrupted"] as const;
    const extras: Partial<TaskView>[] = [
      {},
      { waitingCardId: "c" },
      { minimizedCardId: "c" },
      { backlogSince: 1 },
      { startPolicy: "when-ready" },
    ];
    for (const status of ["open", "active", "done", "dropped"] as const)
      for (const activity of activities)
        for (const workPosture of postures)
          for (const extra of extras) {
            const row = task({
              status,
              activity,
              ...(workPosture ? { workPosture } : {}),
              ...extra,
            });
            const group = nowGroupOf(row);
            const at = boardStatusOf(row);
            expect(at === null).toBe(group === null);
            if (at === null) continue;
            expect(BOARD_STATUSES).toContain(at);
            // The grouping the phone and the command line read is untouched: only Working is split,
            // and whatever waits on the captain joins its still half.
            if (group === "working") expect(["idle", "working"]).toContain(at);
            else expect(at).toBe(group === "waiting" ? "idle" : group);
            expect(waitsOnYou(row)).toBe(group === "waiting");
            // No Idle tile ever reads as Working or gives no reason.
            if (at === "idle") {
              const { word, reason } = boardReadingOf(row, 0);
              expect(word).not.toBe("Working");
              expect(reason).not.toBe("");
            }
          }
  });
});
