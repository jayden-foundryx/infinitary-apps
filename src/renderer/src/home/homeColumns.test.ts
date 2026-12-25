import { describe, expect, it } from "vitest";
import { BOARD_LEAST, homeColumns, SIDE_WIDTH } from "./homeColumns";

/**
 * Intent: the captain's "the board of all tasks is on screen by default
 * beside the chat". Failure: a column leaves the window, the two overlap,
 * or a narrow window squeezes the conversation instead of the board.
 */
/** The narrowest window with room for all three. */
const BOARD_LEAST_ROOM = SIDE_WIDTH + 22 + 400 + 22 + BOARD_LEAST + 18;
const at = (windowWidth: number, left = 0, right = 0) => ({ windowWidth, left, right });

describe("the home's columns", () => {
  it("hold all three, apart and inside the window, in either text direction", () => {
    for (let width = BOARD_LEAST_ROOM; width <= 2600; width += 37)
      for (const rightToLeft of [false, true]) {
        const { side, talk, board } = homeColumns(at(width), rightToLeft);
        if (!board) throw new Error(`no board at ${width}`);
        const [first, second, third] = rightToLeft ? [board, talk, side] : [side, talk, board];
        expect(first.left).toBeGreaterThanOrEqual(0);
        expect(first.left + first.width).toBeLessThan(second.left);
        expect(second.left + second.width).toBeLessThan(third.left);
        expect(third.left + third.width).toBeLessThanOrEqual(width);
        expect(board.width).toBeGreaterThan(talk.width * 0.9);
      }
  });

  it("give up the board first, and center the conversation beside the sessions", () => {
    const { side, talk, board } = homeColumns(at(BOARD_LEAST_ROOM - 1));
    expect(board).toBeNull();
    expect((talk.left - side.width) * 2 + talk.width).toBeCloseTo(
      BOARD_LEAST_ROOM - 1 - side.width,
    );
    const least = homeColumns(at(680));
    expect(least.side.width).toBeLessThan(side.width);
    expect(least.talk.left).toBeGreaterThan(least.side.width);
    expect(least.talk.left + least.talk.width).toBeLessThan(680);
  });

  it("stay clear of a docked panel, which can cost the board its room", () => {
    const { talk, board } = homeColumns(at(1600, 320));
    expect(talk.left).toBeGreaterThan(320);
    expect(board).not.toBeNull();
    expect(homeColumns(at(1300, 320)).board).toBeNull();
  });
});
