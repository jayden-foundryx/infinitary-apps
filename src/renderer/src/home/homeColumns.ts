import { useMemo } from "react";
import { useHomePanels } from "../app/homePanels";
import { type ShellLayout, useShellLayout } from "../app/shellLayout";

/**
 * Where the home's three columns stand (docs/renderer.md, "The home
 * screen"), in px from the window's left edge: the sessions, the
 * conversation, whose width the message box under it takes too, and the
 * board. The board gives way first: where the room beside the sessions holds
 * no board of a readable width, the conversation stands alone in the middle.
 */
export type HomeColumns = {
  side: { left: number; width: number };
  talk: { left: number; width: number };
  board: { left: number; width: number } | null;
};

/** The sessions' width, and where a large Size leaves the page narrow. */
export const SIDE_WIDTH = 236;
const SIDE_NARROW = 176;
const SIDE_NARROW_BELOW = 720;
/** The conversation's own margin on each side, and the board's from the window's edge. */
const TALK_MARGIN = 22;
const BOARD_EDGE = 18;
const TALK_LEAST = 400;
const TALK_MOST = 516;
/** The board's narrowest: five columns a person can read (`BOARD_BESIDE_COLUMNS_MIN_WIDTH`). */
export const BOARD_LEAST = 520;
/** A conversation alone keeps a line a person can read. */
const TALK_ALONE_MOST = 720;

export function homeColumns(
  layout: Pick<ShellLayout, "windowWidth" | "left" | "right">,
  rightToLeft = false,
): HomeColumns {
  const whole = layout.windowWidth - layout.left - layout.right;
  const side = whole < SIDE_NARROW_BELOW ? SIDE_NARROW : SIDE_WIDTH;
  const room = whole - side;
  const beside = Math.min(TALK_MOST, room - 2 * TALK_MARGIN - BOARD_EDGE - BOARD_LEAST);
  // Measured from the edge the reading starts at, then turned for a right-to-left window.
  const place = (start: number, width: number) => ({
    left: layout.left + (rightToLeft ? whole - start - width : start),
    width,
  });
  if (beside < TALK_LEAST) {
    const width = Math.max(0, Math.min(TALK_ALONE_MOST, room - 2 * TALK_MARGIN));
    return {
      side: place(0, side),
      talk: place(side + (room - width) / 2, width),
      board: null,
    };
  }
  const board = room - 2 * TALK_MARGIN - BOARD_EDGE - beside;
  return {
    side: place(0, side),
    talk: place(side + TALK_MARGIN, beside),
    board: place(side + 2 * TALK_MARGIN + beside, board),
  };
}

export function useHomeColumns(): HomeColumns {
  const { windowWidth, left, right } = useShellLayout();
  const panels = useHomePanels((s) => s.shown);
  const rightToLeft = document.documentElement.dir === "rtl";
  return useMemo(
    // The side panels are folded away here until the captain asks for them.
    () =>
      homeColumns({ windowWidth, left: panels ? left : 0, right: panels ? right : 0 }, rightToLeft),
    [windowWidth, left, right, panels, rightToLeft],
  );
}
