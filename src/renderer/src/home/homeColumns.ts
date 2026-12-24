import { useMemo } from "react";
import { promptFoldsRails } from "../app/promptGeometry";
import { type ShellLayout, useShellLayout } from "../app/shellLayout";

/**
 * Where the home's two columns stand (docs/renderer.md, "The home screen"),
 * in px from the window's left edge: the conversation, whose width the
 * message box under it takes too, and the board beside it. The board gives
 * way first: where the room between the docked panels holds no board of a
 * readable width, the conversation stands alone in the middle of it.
 */
export type HomeColumns = {
  talk: { left: number; width: number };
  board: { left: number; width: number } | null;
};

const MARGIN = 24;
const GAP = 24;
/** The narrowest room that holds both: the board is then two of its columns wide. */
export const BOARD_LEAST_ROOM = 1080;
const TALK_LEAST = 440;
const TALK_MOST = 640;
/** The conversation's share of the room beside a board. */
const TALK_SHARE = 0.42;
/** A conversation alone keeps a line a person can read. */
const TALK_ALONE_MOST = 720;

export function homeColumns(
  layout: Pick<ShellLayout, "windowWidth" | "left" | "right">,
  rightToLeft = false,
): HomeColumns {
  const folded = promptFoldsRails(layout.windowWidth, layout.left, layout.right);
  const from = folded ? 0 : layout.left;
  const room = layout.windowWidth - from - (folded ? 0 : layout.right);
  if (room < BOARD_LEAST_ROOM) {
    const width = Math.min(TALK_ALONE_MOST, room - 2 * MARGIN);
    return { talk: { left: from + (room - width) / 2, width }, board: null };
  }
  const talk = Math.round(Math.min(TALK_MOST, Math.max(TALK_LEAST, room * TALK_SHARE)));
  const board = room - 2 * MARGIN - GAP - talk;
  return rightToLeft
    ? {
        talk: { left: from + MARGIN + board + GAP, width: talk },
        board: { left: from + MARGIN, width: board },
      }
    : {
        talk: { left: from + MARGIN, width: talk },
        board: { left: from + MARGIN + talk + GAP, width: board },
      };
}

export function useHomeColumns(): HomeColumns {
  const { windowWidth, left, right } = useShellLayout();
  const rightToLeft = document.documentElement.dir === "rtl";
  return useMemo(
    () => homeColumns({ windowWidth, left, right }, rightToLeft),
    [windowWidth, left, right, rightToLeft],
  );
}
