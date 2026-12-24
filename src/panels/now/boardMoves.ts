import type {
  PanelDropReview,
  PanelTaskDetail,
  PanelTaskMove,
  PanelTaskRow,
} from "@infinitary/contracts";
import {
  DROP_WORDS,
  dropConfirmLead,
  dropPartsLine,
  dropReviewKeys,
  dropUnderwayLine,
  dropWaitingLine,
  PIN_WORDS,
  taskStatusOf,
  waitsOnYou,
} from "@infinitary/ui";
import type { BoardColumn, BoardLane, RecordLane } from "./boardTiles";
import * as m from "./messages.generated";
import { isCardOnly } from "./rows";

type DropEffects = NonNullable<PanelTaskDetail["dropEffects"]>;

/**
 * What the task board does with a tile moved onto a lane (docs/task-board.md,
 * "Moves"; FI3-979 piece 3). Pure, so a drag, the ⋯ menu and a unit test
 * read the same rules: every move is one of the six the panel API runs
 * (`tasks.run`: Start, Drop task, queue and unqueue, through the task
 * record's own path), or points at the task's card, and none changes
 * priority, order, project, parent or dependencies. Which of the record's
 * ends a drop takes is the row's own say (`moves`, from the record's rule).
 *
 * The lanes below are the record's own (`nowGroupOf`), as the phone's row
 * moves read them too; `boardDropOf` puts the board's five columns on them.
 *
 * - Backlog takes never-started work at once: it waits for the captain's
 *   word again, its blockers and holds kept. It takes started work at once
 *   too (INF-2062): its turn stops, its work stays, and nothing wakes it
 *   until Start, which asks once and picks it up in the same conversation.
 * - Queued takes never-started work with no parts: at once while a blocker
 *   or hold stands, and after asking once when it could start at once.
 * - Working is the record's Start: it asks once, and refuses blocked, held,
 *   parent, queued, started and closed work, except started work in the
 *   backlog, which it picks up again.
 * - Waiting on you is never a target: only a ready decision
 *   puts a task there.
 * - Done brings the task's completion card forward while one is up; the
 *   card merges, the drop never does.
 * - The Drop task tray is the record's Drop task: it asks once in the
 *   record's words and refuses open parts.
 * - A waiting tile goes nowhere but Drop task (and Done, to its completion
 *   card); Done and Dropped tiles never move; a drop on its own lane
 *   changes nothing.
 */

/** Where a tile can be dropped: one of the five columns, or the foot's Drop task tray. */
export type BoardTarget = BoardColumn | "drop";

/** Where a move by the record's own grouping goes; the phone's row moves name the same ones. */
export type RecordTarget = "waiting" | "backlog" | "queued" | "working" | "landed" | "drop";
type RecordColumn = Exclude<RecordTarget, "waiting" | "drop">;

export type BoardMoveContext = {
  /** The task's completion card while it is up on the stack, else null. */
  completionCardId: string | null;
};

/**
 * What a row says about its card: its waiting card settles with a merge
 * while it is up (`waitingCardMerges`), so that card is its completion card.
 */
export function moveContextOf(task: PanelTaskRow): BoardMoveContext {
  return {
    completionCardId: task.waitingCardMerges && task.waitingCardId ? task.waitingCardId : null,
  };
}

/** Open work that has never started: the record's Drop task, not its stop, ends it. */
export function isUnstartedWork(
  task: Pick<PanelTaskRow, "kind" | "status" | "startedAt" | "activity">,
): boolean {
  return (
    task.kind === "work" &&
    task.status === "open" &&
    task.startedAt == null &&
    task.activity == null
  );
}

/** A move that asks once on the tile where it landed: its sentence and its confirm button. */
export type BoardAsk = {
  kind: "ask";
  op: Extract<PanelTaskMove, "queue-task" | "start-task" | "drop-task" | "stop-task">;
  sentence: string;
  confirm: string;
};

export type BoardMove =
  /** The tile is already there: nothing changes. */
  | { kind: "none"; text: string }
  | { kind: "refused"; text: string }
  /** A move written at once: what it will do, and what it did once written. */
  | {
      kind: "now";
      op: "queue-task" | "unqueue-task" | "continue-task";
      text: string;
      done: string;
    }
  | BoardAsk
  /** Brings the task's completion card forward; it writes nothing. */
  | { kind: "card"; cardId: string; text: string };

export const BOARD_LABELS = {
  get QUEUE_LABEL() {
    return m.nowPanelBoardQueueLabel();
  },
  get UNQUEUE_LABEL() {
    return m.nowPanelBoardUnqueueLabel();
  },
  get START_LABEL() {
    return m.nowPanelBoardStartLabel();
  },
  get START_NOW_LABEL() {
    return m.nowPanelBoardStartNowLabel();
  },
  get PIN_DETAIL() {
    return m.nowPanelBoardPinDetail();
  },
  get UNPIN_DETAIL() {
    return m.nowPanelBoardUnpinDetail();
  },
  get STARTED_BACKLOG_TEXT() {
    return m.nowPanelBoardStartedBacklogText();
  },
};

/** What the board's live line says as a move goes. */
export const BOARD_SAID = {
  get dragStarted() {
    return m.nowPanelBoardDragStarted();
  },
  /** A move the captain cancelled, or a drag he let go of with Esc. */
  get moveCancelled() {
    return m.nowPanelBoardMoveCancelled();
  },
} as const;

/** "FM3K-3", "FM3K-3 and FM3K-4", "FM3K-3, FM3K-4 and FM3K-5". */
function keyList(keys: readonly string[]): string {
  if (keys.length <= 1) return keys[0] ?? m.nowPanelBoardAnotherTask();
  return m.nowPanelBoardKeyList({ keys: keys.slice(0, -1).join(", "), last: keys.at(-1) ?? "" });
}

const blockedOf = (task: PanelTaskRow) => task.flags.blocked || task.blockedBy.length > 0;
const hasParts = (task: PanelTaskRow) => task.children.total > 0;

/** Whether a tile in `lane` can be picked up at all: Done and Dropped tiles never move. */
export function boardMovable(lane: BoardLane | RecordLane): boolean {
  return lane !== "landed" && lane !== "dropped";
}

/**
 * The lane the record's own grouping gives a tile the board draws in `lane`:
 * Idle holds what waits on the captain and what rests in Working.
 */
export function recordLaneOf(task: PanelTaskRow, lane: BoardLane): RecordLane {
  if (lane !== "idle") return lane;
  return waitsOnYou(task) ? "waiting" : "working";
}

/** Interrupted work whose record offers Continue: not a turn held after the app stopped under it twice. */
function continuesOf(task: PanelTaskRow): boolean {
  return (
    !waitsOnYou(task) &&
    taskStatusOf(task).mark === "interrupted" &&
    task.moves?.["continue-task"].ok !== false
  );
}

/**
 * What dropping a tile on one of the board's five columns, or the Drop task
 * tray, does: the record's own moves (`boardMoveOf`) under the column's
 * name, so no drop can make a task look idle or working when it is not.
 *
 * - Idle never takes a tile: a task is there because it waits or stopped. A
 *   working one is told that Backlog stops it.
 * - Working, from Idle, is Continue on interrupted work, exactly as its menu
 *   and its record run it. A task that waits on the captain is answered on
 *   its card, and any other goes back when its crewmate carries on.
 */
export function boardDropOf(
  task: PanelTaskRow,
  from: BoardLane,
  target: BoardTarget,
  context: BoardMoveContext,
): BoardMove {
  const lane = recordLaneOf(task, from);
  if (target === from || (target === "idle" && lane === "waiting")) {
    return boardMoveOf(task, lane, lane as RecordTarget, context);
  }
  if (target === "idle") {
    if (!boardMovable(from)) return { kind: "refused", text: m.nowPanelBoardMoveClosed() };
    return {
      kind: "refused",
      text: lane === "working" ? m.nowPanelBoardMoveNotIdle() : m.nowPanelBoardMoveNotIdleByHand(),
    };
  }
  if (target === "working" && from === "idle" && lane === "working") {
    return continuesOf(task)
      ? {
          kind: "now",
          op: "continue-task",
          text: m.nowPanelBoardMenuContinueDetail(),
          done: m.nowPanelBoardDoneContinued({ key: task.key }),
        }
      : { kind: "refused", text: m.nowPanelBoardMoveNotWorking() };
  }
  const move = boardMoveOf(task, lane, target, context);
  if (target !== "queued" || move.kind !== "now") return move;
  // The column is Queue next here; the record's own words name the Tasks group.
  return {
    ...move,
    done: blockedOf(task)
      ? m.nowPanelBoardMovedNextBlocked({ key: task.key, waitsOn: keyList(task.blockedBy) })
      : m.nowPanelBoardMovedNextHeld({ key: task.key }),
  };
}

/** What moving a task from one of the record's own lanes to another does, whatever columns the board draws. */
export function boardMoveOf(
  task: PanelTaskRow,
  from: RecordLane,
  target: RecordTarget,
  context: BoardMoveContext,
): BoardMove {
  const key = task.key;
  if (!boardMovable(from)) {
    return { kind: "refused", text: m.nowPanelBoardMoveClosed() };
  }
  if (target === from) {
    return {
      kind: "none",
      text: m.nowPanelBoardMoveAlreadyHere(),
    };
  }
  if (target === "waiting") {
    return {
      kind: "refused",
      text: m.nowPanelBoardMoveNotWaiting(),
    };
  }
  if (target === "drop") return dropMoveOf(task);
  if (target === "landed") {
    return context.completionCardId
      ? {
          kind: "card",
          cardId: context.completionCardId,
          text: m.nowPanelBoardMoveShowsMergeCard(),
        }
      : {
          kind: "refused",
          text: m.nowPanelBoardMoveNoMergeCard(),
        };
  }
  if (from === "waiting") {
    return {
      kind: "refused",
      text: task.waitingCardId
        ? m.nowPanelBoardMoveAnswerCardFirst()
        : m.nowPanelBoardMoveWaitsForYou(),
    };
  }
  if (from === "queued" && taskStatusOf(task).mark === "starting") {
    return { kind: "refused", text: m.nowPanelBoardMoveStarting() };
  }
  if (task.status === "active") return startedMoveOf(task, from, target);
  if (from === "working" || !isUnstartedWork(task)) {
    return { kind: "refused", text: m.nowPanelBoardMoveAlreadyStarted() };
  }
  const blocked = blockedOf(task);
  const waitsOn = keyList(task.blockedBy);
  if (target === "backlog") {
    return hasParts(task)
      ? { kind: "refused", text: m.nowPanelBoardMoveParentToBacklog() }
      : {
          kind: "now",
          op: "unqueue-task",
          text: m.nowPanelBoardMoveToBacklog(),
          done: m.nowPanelBoardMovedToBacklog({ key }),
        };
  }
  if (target === "queued") {
    if (hasParts(task)) {
      return { kind: "refused", text: m.nowPanelBoardMoveParentToQueue() };
    }
    if (blocked) {
      return {
        kind: "now",
        op: "queue-task",
        text: m.nowPanelBoardMoveQueuedBlocked({ waitsOn }),
        done: m.nowPanelBoardMovedQueuedBlocked({ key, waitsOn }),
      };
    }
    if (task.flags.held) {
      return {
        kind: "now",
        op: "queue-task",
        text: m.nowPanelBoardMoveQueuedHeld(),
        done: m.nowPanelBoardMovedQueuedHeld({ key }),
      };
    }
    return {
      kind: "ask",
      op: "queue-task",
      sentence: m.nowPanelBoardAskQueue({ key }),
      confirm: BOARD_LABELS.QUEUE_LABEL,
    };
  }
  // Working: the record's Start.
  if (blocked) {
    return {
      kind: "refused",
      text:
        task.blockedBy.length > 1
          ? m.nowPanelBoardMoveBlockedMany({ waitsOn })
          : m.nowPanelBoardMoveBlockedOne({ waitsOn }),
    };
  }
  if (task.flags.held) {
    return {
      kind: "refused",
      text: m.nowPanelBoardMoveHeld(),
    };
  }
  if (hasParts(task)) {
    return {
      kind: "refused",
      text: m.nowPanelBoardMoveParentStart(),
    };
  }
  if (task.startPolicy === "when-ready") {
    return {
      kind: "refused",
      text: m.nowPanelBoardMoveAlreadyQueued(),
    };
  }
  return {
    kind: "ask",
    op: "start-task",
    sentence: m.nowPanelBoardAskStart({ key }),
    confirm: BOARD_LABELS.START_LABEL,
  };
}

/**
 * Started work (INF-2062): Backlog stops its turn and keeps its work, at
 * once; from the backlog, Working is Start, which asks once. Queued never
 * takes started work.
 */
function startedMoveOf(task: PanelTaskRow, from: RecordLane, target: RecordColumn): BoardMove {
  const key = task.key;
  if (target === "backlog") {
    return task.moves?.["unqueue-task"].ok === false
      ? { kind: "refused", text: task.moves["unqueue-task"].text }
      : {
          kind: "now",
          op: "unqueue-task",
          text: BOARD_LABELS.STARTED_BACKLOG_TEXT,
          done: m.nowPanelBoardMovedStartedToBacklog({ key }),
        };
  }
  if (target === "working" && from === "backlog") {
    return {
      kind: "ask",
      op: "start-task",
      sentence: m.nowPanelBoardAskStartAgain({ key }),
      confirm: BOARD_LABELS.START_LABEL,
    };
  }
  return {
    kind: "refused",
    text:
      from === "backlog"
        ? m.nowPanelBoardMoveStartedInBacklog()
        : m.nowPanelBoardMoveAlreadyStarted(),
  };
}

/** What Back to backlog does to started work, before and as it moves. */
export const STARTED_BACKLOG_TEXT = BOARD_LABELS.STARTED_BACKLOG_TEXT;

/** The Drop task tray: the record's own Drop task, which asks once. */
function dropMoveOf(task: PanelTaskRow): BoardMove {
  // The record's end, as the row says it: Drop task before the work
  // starts, its stop once it has.
  if (task.moves?.["drop-task"].ok) {
    return {
      kind: "ask",
      op: "drop-task",
      sentence: dropConfirmLead(task.key),
      confirm: DROP_WORDS.task,
    };
  }
  if (task.moves?.["stop-task"].ok) {
    return {
      kind: "ask",
      op: "stop-task",
      sentence: dropConfirmLead(task.key, true),
      confirm: DROP_WORDS.task,
    };
  }
  return { kind: "refused", text: m.nowPanelBoardMoveCannotDrop() };
}

/**
 * The record's own confirmation for never-started work, read from the
 * effects its record lists (`tasks.detail`'s `dropEffects`): the sentence the
 * record asks with, saying its open parts stay planned, and the review the
 * host checks again.
 */
export function dropAskOf(
  key: string,
  effects: DropEffects | null | undefined,
): { kind: "ask"; sentence: string; review: PanelDropReview } | { kind: "refused"; text: string } {
  if (!effects) return { kind: "refused", text: m.nowPanelBoardDropChanged({ key }) };
  return {
    kind: "ask",
    sentence: [
      dropConfirmLead(key),
      dropPartsLine(effects.parts),
      dropWaitingLine(effects.waiting),
      dropUnderwayLine(effects.underway),
    ]
      .filter(Boolean)
      .join(" "),
    review: dropReviewKeys(effects),
  };
}

/** What Pin or Unpin did, for the live line. */
export function boardPinText(key: string, pinned: boolean): string {
  return pinned ? m.nowPanelBoardDonePinned({ key }) : m.nowPanelBoardDoneUnpinned({ key });
}

/** What a confirmed move or a menu entry the host accepted did, for the live line. */
export function boardDoneText(key: string, op: PanelTaskMove): string {
  switch (op) {
    case "show-card":
      return m.nowPanelBoardDoneCardShown({ key });
    case "queue-task":
      return m.nowPanelBoardDoneQueued({ key });
    case "unqueue-task":
      return m.nowPanelBoardDoneUnqueued({ key });
    case "start-again":
      return m.nowPanelBoardDoneStartedAgain({ key });
    case "start-task":
      return m.nowPanelBoardDoneStarting({ key });
    case "continue-task":
      return m.nowPanelBoardDoneContinued({ key });
    case "drop-task":
      return m.nowPanelBoardDoneDropped({ key });
    case "stop-task":
      return m.nowPanelBoardDoneStopped({ key });
  }
}

export type BoardMenuEntry =
  | {
      id: "open" | "card" | "pin" | "continue" | "queue" | "unqueue" | "start" | "drop";
      label: string;
      /** The sub-line under the label: what it does, or why it cannot. */
      detail?: string;
      disabled?: boolean;
      danger?: boolean;
      /** The move it makes, exactly as the matching drop does; none for Open record, Show the card or Continue. */
      target?: BoardTarget;
    }
  | { separator: true };

/**
 * A tile's ⋯ menu, the pointer's and the keyboard's way to do what a drag
 * does: Open record; Show the card while a decision waits; Continue on
 * interrupted work that is not held after the app stopped under it twice; Queue it or Back to backlog and Start now on open work;
 * Back to backlog on started work, and Start now on started work in the
 * backlog (INF-2062); Pin or Unpin, which keeps the task at the top of
 * Tasks (INF-3127); then Drop task, last, in danger. An entry that cannot run stays listed,
 * dim, with its reason. Done and Dropped tiles have no menu.
 */
export function boardMenuOf(
  task: PanelTaskRow,
  lane: RecordLane,
  context: BoardMoveContext,
): BoardMenuEntry[] {
  if (isCardOnly(task)) return [{ id: "card", label: m.nowPanelBoardMenuShowCard() }];
  if (!boardMovable(lane)) return [];
  const entries: BoardMenuEntry[] = [{ id: "open", label: m.nowPanelBoardMenuOpenRecord() }];
  if (lane === "waiting" && (task.waitingCardId || task.minimizedCardId))
    entries.push({ id: "card", label: m.nowPanelBoardMenuShowCard() });
  // The row's own Continue says no where its record offers none, such as a turn held
  // after the app stopped under it twice (recordBarOf).
  if (lane === "working" && continuesOf(task)) {
    entries.push({
      id: "continue",
      label: m.nowPanelBoardMenuContinue(),
      detail: m.nowPanelBoardMenuContinueDetail(),
    });
  }
  if (lane === "working" && task.status === "active") {
    const move = boardMoveOf(task, lane, "backlog", context);
    entries.push({
      id: "unqueue",
      label: BOARD_LABELS.UNQUEUE_LABEL,
      detail: move.kind === "refused" ? move.text : m.nowPanelBoardMenuStopDetail(),
      disabled: move.kind === "refused",
      target: "backlog",
    });
  }
  if (lane === "backlog" || lane === "queued") {
    const target = lane === "backlog" ? "queued" : "backlog";
    const move = boardMoveOf(task, lane, target, context);
    entries.push({
      id: lane === "backlog" ? "queue" : "unqueue",
      label: lane === "backlog" ? BOARD_LABELS.QUEUE_LABEL : BOARD_LABELS.UNQUEUE_LABEL,
      detail:
        move.kind === "refused"
          ? move.text
          : lane === "queued"
            ? m.nowPanelBoardMenuUnqueueDetail()
            : move.kind === "ask"
              ? m.nowPanelBoardMenuQueueAskDetail()
              : blockedOf(task)
                ? m.nowPanelBoardMenuQueueBlockedDetail({ waitsOn: keyList(task.blockedBy) })
                : m.nowPanelBoardMenuQueueHeldDetail(),
      disabled: move.kind === "refused",
      target,
    });
    const start = boardMoveOf(task, lane, "working", context);
    entries.push({
      id: "start",
      label: BOARD_LABELS.START_NOW_LABEL,
      detail: start.kind === "refused" ? start.text : m.nowPanelBoardMenuStartDetail(),
      disabled: start.kind === "refused",
      target: "working",
    });
  }
  // After the moves, so the keys and the hand that walk a menu to a move find it where it was.
  entries.push(
    task.pinnedAt === undefined
      ? { id: "pin", label: PIN_WORDS.pin, detail: BOARD_LABELS.PIN_DETAIL }
      : { id: "pin", label: PIN_WORDS.unpin, detail: BOARD_LABELS.UNPIN_DETAIL },
  );
  const drop = boardMoveOf(task, lane, "drop", context);
  entries.push(
    { separator: true },
    {
      id: "drop",
      label: DROP_WORDS.task,
      detail: drop.kind === "refused" ? drop.text : m.nowPanelBoardMenuDropDetail(),
      disabled: drop.kind === "refused",
      danger: true,
      target: "drop",
    },
  );
  return entries;
}
