import * as m from "./i18n/messages.generated.ts";
import { type NowGroupInput, nowGroupOf, workingLightOf } from "./nowPanel";
import {
  TASK_STATUS_WORDS,
  type TaskStatusInput,
  type TaskStatusReading,
  taskStatusOf,
} from "./taskPresentation";
import type { TaskView } from "./tasks";

/**
 * The task board's five fixed statuses (docs/task-board.md, "What it shows"), read
 * on top of the shared grouping: `nowGroupOf` still says which Tasks group a
 * task is in, for the Tasks panel, the command line and the phone, and this
 * says which column of the board it is in. Every task the grouping lists is
 * in exactly one, and none is stored: each is read again from the task's own
 * facts at every push.
 *
 * - `backlog` - the Backlog group: work that waits for the captain's word.
 * - `queued`  - Queue next: the Queued group, work that starts by itself and
 *               work that is starting.
 * - `idle`    - work that is not moving: everything that waits on the
 *               captain, started or not, and started work that waits on
 *               checks, other work, a clock or someone outside, or stopped.
 * - `working` - started work moving now, by its own turn, by background work
 *               the host sees, or in the first mate's hands
 *               (`workingLightOf`'s `now`), or switching to another model.
 * - `landed`  - Done: work done within the board's recent window.
 */
export const BOARD_STATUSES = ["backlog", "queued", "idle", "working", "landed"] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];

/** Each status's name as the board heads its column, in the process's language. */
export const BOARD_STATUS_TITLES: Readonly<Record<BoardStatus, string>> = {
  get backlog() {
    return m.taskGroupBacklog();
  },
  get queued() {
    return m.taskBoardQueued();
  },
  get idle() {
    return m.taskBoardIdle();
  },
  get working() {
    return m.taskGroupWorking();
  },
  get landed() {
    return m.taskBoardLanded();
  },
};

/** What the board's rule reads of a task: what the grouping reads, and a model switch under way. */
export type BoardStatusInput = NowGroupInput & Partial<Pick<TaskView, "modelSwitch">>;

/** Whether a task waits on the captain: the board marks it and lists it first in Idle. */
export function waitsOnYou(task: NowGroupInput): boolean {
  return nowGroupOf(task) === "waiting";
}

/** The one board status a task has, or null for a task the grouping leaves out. */
export function boardStatusOf(task: BoardStatusInput): BoardStatus | null {
  const group = nowGroupOf(task);
  if (group === "waiting") return "idle";
  if (group !== "working") return group;
  return workingLightOf(task) === "now" || task.modelSwitch?.state === "switching"
    ? "working"
    : "idle";
}

/**
 * How a task reads on the board: its shared status reading (`taskStatusOf`),
 * its word agreeing with the column it is in. In Idle that is Waiting on you,
 * Interrupted or Idle, never Working for a crewmate that only waits for its
 * checks; the reason beside it says why in the shared words, and a task that
 * waits on the captain through a card put aside, or before it ever started,
 * says that.
 */
export function boardReadingOf(
  task: BoardStatusInput & TaskStatusInput & Pick<TaskView, "startedAt">,
  now = Date.now(),
): TaskStatusReading {
  const reading = taskStatusOf(task, now);
  if (boardStatusOf(task) !== "idle") return reading;
  if (waitsOnYou(task)) {
    const reason = reading.mark === "waiting" ? reading.reason : m.taskBoardPutAside();
    const unstarted = task.status === "open" && task.startedAt === null;
    return {
      ...(reading.mark === "waiting" ? reading : {}),
      mark: "waiting",
      word: TASK_STATUS_WORDS.waiting,
      reason: [reason, unstarted ? m.taskBoardNotStarted() : ""].filter(Boolean).join(" · "),
    };
  }
  if (reading.mark === "interrupted") return reading;
  // A wait for checks keeps the mark the stage draws it with; every other rest is the idle mark.
  return { ...reading, mark: reading.wait ? reading.mark : "idle", word: TASK_STATUS_WORDS.idle };
}
