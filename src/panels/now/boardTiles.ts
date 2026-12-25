import type { PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import {
  BOARD_STATUS_TITLES,
  BOARD_STATUSES,
  type BoardStatus,
  boardStatusOf,
  closedPastWeek,
  foldForSearch,
  NOW_GROUP_TITLES,
  type NowGroup,
  nowGroupOf,
  pinnedPastWeek,
  waitsOnYou,
} from "@infinitary/ui";
import * as m from "./messages.generated";
import {
  backlogOrder,
  carriesTag,
  failedStartCount,
  NO_TAG,
  restingLast,
  type TagFilter,
  tagProjectOf,
} from "./rows";

/**
 * What the task board lists and where (docs/task-board.md; the design
 * skill's `components/now/TaskBoard`). Pure, so the board (./cards/board.tsx)
 * paints it and a unit test reads it.
 *
 * The board reads the Tasks panel's set, each task in one of five fixed
 * statuses (`boardStatusOf`, from the panel library, which reads the panel's
 * own grouping), so a tile and a row never disagree on a task's own state.
 * The panel keeps a working parent's tree together; the board shows each
 * task once under its own state instead, and a child nests under its parent
 * only when both are in the same lane - otherwise it stands alone, its word
 * "part of KEY".
 *
 * The Board view is five columns, Backlog, Queue next, Idle, Working and
 * Done, and the paged lists are where a long lane is browsed: Waiting on you,
 * the part of Idle that waits on the captain; Backlog; Done · 7d; Dropped ·
 * 7d; and the earlier matches Find reaches. Nothing draws more than a page
 * at once.
 */

/** The five columns, left to right: the order work moves through. */
export const BOARD_COLUMNS = BOARD_STATUSES;
export type BoardColumn = BoardStatus;

/**
 * Every place a tile can be: a column, Waiting on you's own list (the same
 * tasks Idle lists first), the dropped list, or the earlier matches Find
 * reached beyond the board's seven days.
 */
export type BoardLane = BoardColumn | "waiting" | "dropped" | "earlier";

/**
 * A lane by the record's own grouping: what the moves (./boardMoves.ts) and
 * the phone's copy of them read, which never changes with the columns.
 */
export type RecordLane = NowGroup | "dropped" | "earlier";

/** Each lane's name, in the board's own language. */
export const BOARD_LANE_LABELS: Readonly<Record<BoardLane, string>> = {
  get backlog() {
    return BOARD_STATUS_TITLES.backlog;
  },
  get queued() {
    return BOARD_STATUS_TITLES.queued;
  },
  get idle() {
    return BOARD_STATUS_TITLES.idle;
  },
  get working() {
    return BOARD_STATUS_TITLES.working;
  },
  get landed() {
    return BOARD_STATUS_TITLES.landed;
  },
  get waiting() {
    return NOW_GROUP_TITLES.waiting;
  },
  get dropped() {
    return m.nowPanelBoardLaneDropped();
  },
  get earlier() {
    return m.nowPanelBoardLaneEarlier();
  },
};

/** What the board shows: the Board view's columns, or one lane as a paged list. Board opens first. */
export type BoardView = "board" | "backlog" | "landed" | "waiting" | "dropped" | "earlier" | "tags";

/** How many tiles a Board column shows at once: a display batch, never a work-in-progress limit. */
export const BOARD_COLUMN_PAGE = 5;
/** How many rows a list shows at once. */
export const BOARD_LIST_PAGE = 20;
/**
 * How many a lane shows at once where the board is too narrow for five
 * columns and stacks them, so all five stay near one another.
 */
export const BOARD_STACKED_PAGE = 3;
/** The narrowest board body, in CSS pixels, that sets the five lanes side by side. */
export const BOARD_COLUMNS_MIN_WIDTH = 720;
/** The same beside a conversation, whose tiles leave out what their column says (docs/task-board.md, "Beside a conversation"). */
export const BOARD_BESIDE_COLUMNS_MIN_WIDTH = 500;
/**
 * How many earlier tasks one search answers at most, as the panel contract
 * names it (`PanelTaskSearch`): an answer this long may have been cut, so
 * the board asks for narrower words.
 */
export const EARLIER_SEARCH_LIMIT = 50;

export const BOARD_EMPTY_WORDS: Readonly<Record<BoardLane, string>> = {
  get waiting() {
    return m.nowPanelBoardEmptyWaiting();
  },
  get backlog() {
    return m.nowPanelBoardEmptyBacklog();
  },
  get queued() {
    return m.nowPanelBoardEmptyQueued();
  },
  get idle() {
    return m.nowPanelBoardEmptyIdle();
  },
  get working() {
    return m.nowPanelBoardEmptyWorking();
  },
  get landed() {
    return m.nowPanelBoardEmptyLanded();
  },
  get dropped() {
    return m.nowPanelBoardEmptyDropped();
  },
  get earlier() {
    return m.nowPanelBoardEmptyEarlier();
  },
};

/** How deep a child tile indents at most, as a Tasks row does. */
export const MAX_TILE_DEPTH = 2;

/** The board's tasks among `ids`, with the parts under each of them at any depth. */
export function boardOf(board: PanelTaskBoard, ids: readonly string[]): PanelTaskBoard {
  const own = new Set(ids);
  const byId = new Map(board.tasks.map((task) => [task.id, task]));
  const among = (task: PanelTaskRow): boolean => {
    const seen = new Set<string>();
    for (let at: PanelTaskRow | undefined = task; at && !seen.has(at.id); ) {
      if (own.has(at.id)) return true;
      seen.add(at.id);
      if (at.parentId !== null && own.has(at.parentId)) return true;
      at = at.parentId === null ? undefined : byId.get(at.parentId);
    }
    return false;
  };
  return { ...board, tasks: board.tasks.filter(among) };
}

/** The repository a task works in: its own, its project's only one, else its project by name. */
export function repositoryOf(task: PanelTaskRow, board: PanelTaskBoard): string {
  if (task.repo) return task.repo.name;
  const project = board.projects.find((each) => each.id === task.projectId);
  const only = project?.repos?.length === 1 ? project.repos[0] : undefined;
  return only?.name ?? project?.name ?? "";
}

export type BoardTile = {
  task: PanelTaskRow;
  /** Nesting under a parent in the same lane. */
  depth: number;
  /** The one dim word, or "". */
  word: string;
};

/** The project chip, Find's words, and the board's own pressed tag (null: All tags). */
export type BoardFilter = { query: string; projectId: string | null; tag?: TagFilter };

/**
 * Where a task is by the record's own grouping, or null when the board leaves it out: pinned work
 * closed before the week lists in Tasks' Pinned alone (INF-3127), and other
 * work closed before the week is never in Done · 7d or Dropped · 7d
 * (`closedPastWeek`), such as a plan the board holds as the parent of open
 * parts, which still name it. `at` is when the board was read.
 */
export function boardLaneOf(task: PanelTaskRow, at: number): RecordLane | null {
  if (pinnedPastWeek(task, at)) return null;
  const lane =
    task.status === "dropped" ? (task.kind === "work" ? "dropped" : null) : nowGroupOf(task);
  return (lane === "landed" || lane === "dropped") && closedPastWeek(task, at) ? null : lane;
}

/** Which column a task's tile is in, Dropped for dropped work, or null when the board leaves it out. */
export function boardColumnOf(task: PanelTaskRow, at: number): BoardColumn | "dropped" | null {
  const lane = boardLaneOf(task, at);
  return lane === null || lane === "dropped" || lane === "earlier"
    ? (lane as "dropped" | null)
    : boardStatusOf(task);
}

/**
 * A tile's one dim word: blocked or held open work first, then open work
 * assigned to the first mate, a crew filing's origin, then the parent of a child standing
 * alone. Priority is its own mark beside the key (`TaskPriorityMark`), never this word.
 */
export function tileWordOf(task: PanelTaskRow, partOf: string | null): string {
  if (task.status === "open" && task.flags.blocked) return "blocked";
  if (task.status === "open" && task.flags.held) return "held";
  // The list row's first-mate word (`wordOf`), so a tile says whose task it
  // is (the captain's answer on INF-8452's review: "Show it under Working,
  // marked first mate, Start off").
  if (task.status === "open" && task.firstmate) return m.nowPanelRowFirstmate();
  if (task.status === "open" && task.foundOn)
    return m.nowPanelBoardTileFoundOn({ key: task.foundOn });
  return partOf ? m.nowPanelBoardTilePartOf({ key: partOf }) : "";
}

function matches(task: PanelTaskRow, filter: BoardFilter): boolean {
  if (filter.projectId && task.projectId !== filter.projectId) return false;
  if (!carriesTag(task, filter.tag)) return false;
  const q = foldForSearch(filter.query.trim());
  if (!q) return true;
  return foldForSearch(task.title).includes(q) || foldForSearch(task.key).includes(q);
}

/**
 * Tiles per lane, every lane present: by priority then oldest first, Done
 * and Dropped newest first, Backlog's failed starts first (`backlogOrder`),
 * Idle's tasks that wait on the captain before every other, a child under
 * its parent when both share a column. A task that waits on the captain
 * always stands alone, so no parent holds it down the lane. Waiting on you is
 * those same tiles again, for its own list; it comes last, so a reader that
 * looks a task up finds its column first.
 */
export function boardTilesOf(
  board: PanelTaskBoard,
  filter: BoardFilter,
): Map<BoardLane, BoardTile[]> {
  const byId = new Map(board.tasks.map((task) => [task.id, task]));
  const laneOf = new Map<string, BoardLane>();
  const lists = new Map<BoardLane, PanelTaskRow[]>();
  for (const lane of [...BOARD_COLUMNS, "dropped"] as const) lists.set(lane, []);
  for (const task of board.tasks) {
    const lane = boardColumnOf(task, board.at);
    // INF-1137 friction 8: only programs fold their parts. Find still
    // reaches an individual part; ordinary parent/child tasks stay as-is.
    if (!filter.query.trim() && task.parentId && byId.get(task.parentId)?.program) continue;
    if (!lane || !matches(task, filter)) continue;
    laneOf.set(task.id, lane);
    lists.get(lane)?.push(task);
  }
  const tiles = new Map<BoardLane, BoardTile[]>();
  for (const [lane, tasks] of lists) {
    tasks.sort((a, b) =>
      lane === "landed" || lane === "dropped"
        ? (b.closedAt ?? 0) - (a.closedAt ?? 0)
        : lane === "backlog"
          ? backlogOrder(a, b)
          : (lane === "idle" ? Number(waitsOnYou(b)) - Number(waitsOnYou(a)) : 0) ||
            a.priority - b.priority ||
            a.createdAt - b.createdAt,
    );
    // Only a column nests; Dropped lists each tile alone, and so does whatever waits on the captain.
    const nests = (task: PanelTaskRow): boolean => {
      const parent = lane !== "dropped" && task.parentId ? byId.get(task.parentId) : undefined;
      if (!parent || laneOf.get(parent.id) !== lane) return false;
      return lane !== "idle" || !(waitsOnYou(task) || waitsOnYou(parent));
    };
    const childrenOf = new Map<string, PanelTaskRow[]>();
    const roots: PanelTaskRow[] = [];
    for (const task of tasks) {
      if (task.parentId !== null && nests(task)) {
        childrenOf.set(task.parentId, [...(childrenOf.get(task.parentId) ?? []), task]);
      } else {
        roots.push(task);
      }
    }
    const ordered: BoardTile[] = [];
    const place = (task: PanelTaskRow, depth: number) => {
      const alone = depth === 0 && task.parentId !== null;
      const partOf = alone ? (byId.get(task.parentId ?? "")?.key ?? null) : null;
      ordered.push({
        task,
        depth: Math.min(depth, MAX_TILE_DEPTH),
        word: tileWordOf(task, partOf),
      });
      for (const child of childrenOf.get(task.id) ?? []) place(child, depth + 1);
    };
    for (const { root } of restingLast(roots, childrenOf, lane === "idle")) place(root, 0);
    tiles.set(lane, ordered);
  }
  tiles.set(
    "waiting",
    (tiles.get("idle") ?? []).filter((tile) => waitsOnYou(tile.task)),
  );
  return tiles;
}

export type BoardPage = {
  tiles: BoardTile[];
  /** The page shown, clamped to the lane's pages. */
  page: number;
  /** How many pages the lane has; at least one, empty or not. */
  pages: number;
  /** The first and last tile shown, counted from 1; 0 and 0 for an empty lane. */
  first: number;
  last: number;
  total: number;
};

/** A page within a lane of `total` tiles, clamped: a lane that shrank shows its last page. */
export function clampPage(page: number, total: number, size: number): number {
  const last = Math.max(0, Math.ceil(total / size) - 1);
  return Math.min(Math.max(0, Math.floor(page)), last);
}

/**
 * One page of a lane's tiles. A child whose parent sits on another page
 * stands alone here, its word "part of KEY", so paging never hides a child
 * under a parent that is not drawn, and no tile is drawn twice.
 */
export function boardPageOf(tiles: readonly BoardTile[], page: number, size: number): BoardPage {
  const total = tiles.length;
  const at = clampPage(page, total, size);
  const slice = tiles.slice(at * size, at * size + size);
  const keyOf = new Map(tiles.map((tile) => [tile.task.id, tile.task.key]));
  const depthOf = new Map<string, number>();
  const shown = slice.map((tile) => {
    const parentId = tile.task.parentId;
    if (tile.depth > 0 && parentId !== null) {
      const parentDepth = depthOf.get(parentId);
      if (parentDepth === undefined) {
        depthOf.set(tile.task.id, 0);
        return {
          ...tile,
          depth: 0,
          word: tileWordOf(tile.task, keyOf.get(parentId) ?? null),
        };
      }
      const depth = Math.min(parentDepth + 1, MAX_TILE_DEPTH);
      depthOf.set(tile.task.id, depth);
      return depth === tile.depth ? tile : { ...tile, depth };
    }
    depthOf.set(tile.task.id, tile.depth);
    return tile;
  });
  return {
    tiles: shown,
    page: at,
    pages: Math.max(1, Math.ceil(total / size)),
    first: total === 0 ? 0 : at * size + 1,
    last: at * size + slice.length,
    total,
  };
}

/** What Find found earlier: the rows, and whether the search's answer may have been cut. */
export type BoardEarlier = { tiles: BoardTile[]; capped: boolean };

/**
 * The earlier matches for Find's words: done work the search found beyond
 * the board's seven days - never dropped work, an answered question or a
 * decision, never a task the board already lists in a lane, each once - narrowed by the project chip and the words,
 * newest closed first. An answer as long as the search's limit may have
 * been cut before this narrowing, so it is `capped`: partial results,
 * never a total. Nothing without words.
 */
export function boardEarlierOf(
  found: readonly PanelTaskRow[],
  board: PanelTaskBoard,
  filter: BoardFilter,
): BoardEarlier {
  if (!filter.query.trim()) return { tiles: [], capped: false };
  // A task the board lists in a lane; pinned work past the week is in none,
  // so Find reaches it here as any older done work.
  const seen = new Set(
    board.tasks.filter((task) => boardLaneOf(task, board.at) !== null).map((task) => task.id),
  );
  const tiles: BoardTile[] = [];
  for (const task of found) {
    if (task.kind !== "work" || task.status !== "done") continue;
    if (seen.has(task.id) || !matches(task, filter)) continue;
    seen.add(task.id);
    tiles.push({ task, depth: 0, word: "" });
  }
  tiles.sort((a, b) => (b.task.closedAt ?? 0) - (a.task.closedAt ?? 0));
  return { tiles, capped: found.length >= EARLIER_SEARCH_LIMIT };
}

/** The board's count: every task in the five columns, every page of them. */
export function boardCountOf(tiles: ReadonlyMap<BoardLane, readonly BoardTile[]>): number {
  return BOARD_COLUMNS.reduce((sum, lane) => sum + (tiles.get(lane)?.length ?? 0), 0);
}

/** Backlog tasks whose last start failed, for its "· N could not start". */
export function failedInBacklog(tiles: ReadonlyMap<BoardLane, readonly BoardTile[]>): number {
  return failedStartCount((tiles.get("backlog") ?? []).map((tile) => tile.task));
}

/** Crew filings in the backlog the captain has not opened, for its "· N new". */
export function newInBacklog(tiles: ReadonlyMap<BoardLane, readonly BoardTile[]>): number {
  return (tiles.get("backlog") ?? []).filter((tile) => tile.task.filingNew).length;
}

/** The lanes a tag's count and the By tag view count: the five columns. */
export const BOARD_TAG_LANES = BOARD_COLUMNS;
export type BoardTagLane = BoardColumn;

/** A chip of the board's tag row: All tags (`id` null, no count), a tag, or No tag. */
export type BoardTagChip = { id: TagFilter; label: string; count: number | null };

/** One row of the By tag view: a tag, or No tag, and its whole count in each lane. */
export type BoardTagRow = { id: string; name: string; counts: Record<BoardTagLane, number> };

/**
 * The board's tag row, while one project's tags apply (the chip's project,
 * or the only one with tags): All tags, each tag alphabetically, even at 0,
 * then No tag. A count is how many tiles of the five columns pressing the chip would show, after the project chip and Find.
 */
export function boardTagChipsOf(board: PanelTaskBoard, filter: BoardFilter): BoardTagChip[] {
  const rows = boardTagRowsOf(board, filter);
  if (rows.length === 0) return [];
  const total = (row: BoardTagRow) =>
    BOARD_TAG_LANES.reduce((sum, lane) => sum + row.counts[lane], 0);
  return [
    { id: null, label: m.nowPanelAllTags(), count: null },
    ...rows.map((row) => ({ id: row.id, label: row.name, count: total(row) })),
  ];
}

/**
 * The By tag view: each tag of the project, then No tag, against the five
 * columns. The counts are whole, never paged; a task with
 * two tags counts in both rows, and the project chip and Find narrow them.
 * Nothing while no tags apply.
 */
export function boardTagRowsOf(board: PanelTaskBoard, filter: BoardFilter): BoardTagRow[] {
  const project = tagProjectOf(board, filter.projectId);
  if (!project) return [];
  const tiles = boardTilesOf(board, { ...filter, tag: null });
  const row = (id: string, name: string): BoardTagRow => {
    const counts = {} as Record<BoardTagLane, number>;
    for (const lane of BOARD_TAG_LANES)
      counts[lane] = (tiles.get(lane) ?? []).filter((tile) => carriesTag(tile.task, id)).length;
    return { id, name, counts };
  };
  return [
    ...(project.tags ?? []).map((tag) => row(tag.id, tag.name)),
    row(NO_TAG, m.nowPanelNoTag()),
  ];
}

export type BoardChip = { id: string | null; label: string };

export function boardChipsOf(board: PanelTaskBoard): BoardChip[] {
  const withTiles = new Set(
    board.tasks
      .filter((task) => boardLaneOf(task, board.at) !== null)
      .map((task) => task.projectId),
  );
  const projects = board.projects.filter(
    (project) => !project.archived && withTiles.has(project.id),
  );
  if (projects.length < 2) return [];
  return [
    { id: null, label: m.nowPanelBoardAllProjects() },
    ...projects.map((project) => ({ id: project.id, label: project.key })),
  ];
}

/** A tile's centre on screen, which the arrows read to find the nearest tile. */
export type TilePoint = { x: number; y: number };

/** The tiles the keys move through, by their task ids. */
export type BoardNavLayout = {
  /**
   * The lanes, in order - the Board view's columns, or the
   * one list a list view shows - each whole, top to bottom: the tiles on
   * its other pages too, which `at` does not place.
   */
  columns: readonly (readonly string[])[];
  /** The lanes stand one above the other, where the board is too narrow for columns. */
  stacked?: boolean;
};

const BOARD_NAV_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);

function nearest(
  ids: readonly string[],
  point: TilePoint,
  axis: "x" | "y",
  at: (id: string) => TilePoint | undefined,
): string | null {
  let best: string | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const id of ids) {
    const p = at(id);
    if (!p) continue;
    const d = Math.abs(p[axis] - point[axis]);
    if (d < distance) {
      best = id;
      distance = d;
    }
  }
  return best;
}

/**
 * Where an arrow, Home or End moves from tile `from` (docs/keyboard.md,
 * "Lists and Settings"; docs/task-board.md, "Keys"), or null for a key the
 * board does not move on or a move off its edge: ↑ ↓ within a lane and
 * onto its other pages, Home and End to the lane's real ends, ← → to the
 * nearest drawn tile in the next lane that has one. Where the lanes are
 * stacked, ↓ from a lane's end goes on to the top of the next lane that
 * draws a tile, and ↑ from a lane's top back to the end of the one before.
 * The answer may be a tile on another page: the board turns to it.
 */
export function boardNavMove(
  layout: BoardNavLayout,
  from: string,
  key: string,
  at: (id: string) => TilePoint | undefined,
): string | null {
  if (!BOARD_NAV_KEYS.has(key)) return null;
  const point = at(from);
  if (!point) return null;
  const drawn = (lane: readonly string[]) => lane.filter((id) => at(id) !== undefined);
  /** The nearest end of the next lane that way which draws a tile, for stacked lanes. */
  const beyond = (lane: number, step: 1 | -1): string | null => {
    for (let next = lane + step; next >= 0 && next < layout.columns.length; next += step) {
      const beside = drawn(layout.columns[next] ?? []);
      if (beside.length > 0) return (step > 0 ? beside[0] : beside.at(-1)) ?? null;
    }
    return null;
  };
  const c = layout.columns.findIndex((column) => column.includes(from));
  const column = layout.columns[c];
  if (!column) return null;
  const index = column.indexOf(from);
  switch (key) {
    case "ArrowUp":
      return column[index - 1] ?? (layout.stacked ? beyond(c, -1) : null);
    case "ArrowDown":
      return column[index + 1] ?? (layout.stacked ? beyond(c, 1) : null);
    case "Home":
      return column[0] ?? null;
    case "End":
      return column.at(-1) ?? null;
    default: {
      const step = key === "ArrowLeft" ? -1 : 1;
      for (let next = c + step; next >= 0 && next < layout.columns.length; next += step) {
        const beside = drawn(layout.columns[next] ?? []);
        // One lane above another has no tile beside this one: the lane's first, where what waits is.
        if (beside.length > 0)
          return layout.stacked ? (beside[0] ?? null) : nearest(beside, point, "y", at);
      }
      return null;
    }
  }
}
