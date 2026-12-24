import { describe, expect, it } from "vitest";
import { BOARD_LEAST_ROOM, homeColumns } from "./homeColumns";

/**
 * Intent: the captain's "the board of all tasks is on screen by default
 * beside the chat". Failure: a column leaves the window, the two overlap,
 * or a narrow window squeezes the conversation instead of the board.
 */
const at = (windowWidth: number, left = 0, right = 0) => ({ windowWidth, left, right });

describe("the home's columns", () => {
  it("hold both, apart and inside the window, in either text direction", () => {
    for (let width = BOARD_LEAST_ROOM; width <= 2600; width += 37)
      for (const rightToLeft of [false, true]) {
        const { talk, board } = homeColumns(at(width), rightToLeft);
        if (!board) throw new Error(`no board at ${width}`);
        const [first, second] = rightToLeft ? [board, talk] : [talk, board];
        expect(first.left).toBeGreaterThan(0);
        expect(first.left + first.width).toBeLessThan(second.left);
        expect(second.left + second.width).toBeLessThan(width);
        expect(board.width).toBeGreaterThan(talk.width * 0.9);
      }
  });

  it("give up the board first, and center the conversation in the room left", () => {
    const narrow = homeColumns(at(BOARD_LEAST_ROOM - 1));
    expect(narrow.board).toBeNull();
    expect(narrow.talk.left * 2 + narrow.talk.width).toBeCloseTo(BOARD_LEAST_ROOM - 1);
    const least = homeColumns(at(680));
    expect(least.talk.left).toBeGreaterThan(0);
    expect(least.talk.left + least.talk.width).toBeLessThan(680);
  });

  it("stay clear of a docked panel, which can cost the board its room", () => {
    const { talk, board } = homeColumns(at(1600, 320));
    expect(talk.left).toBeGreaterThan(320);
    expect(board).not.toBeNull();
    expect(homeColumns(at(1200, 320)).board).toBeNull();
  });
});
