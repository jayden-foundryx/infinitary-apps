import { expect, it } from "vitest";
import { proseBlocks } from "./Prose";

/**
 * Intent: a main session answers in prose, drawn as it is written. Failure:
 * a list splits at its blank lines or restarts its numbers, or code that is
 * still being written draws as text.
 */
it("reads paragraphs, headings, lists and code", () => {
  expect(
    proseBlocks(
      "# Plan\r\nOne line\nand the next.\n\n1. First\n   goes on\n\n2. Second\n- a dot\n\n```ts\nconst a = 1;\n\n- not a list\n```\nAfter.",
    ),
  ).toEqual([
    { kind: "heading", text: "Plan" },
    { kind: "text", text: "One line\nand the next." },
    { kind: "list", ordered: true, start: 1, items: ["First\ngoes on", "Second"] },
    { kind: "list", ordered: false, start: 1, items: ["a dot"] },
    { kind: "code", text: "const a = 1;\n\n- not a list" },
    { kind: "text", text: "After." },
  ]);
});

it("draws a fence as code before it is closed, and nothing for no words", () => {
  expect(proseBlocks("So:\n```\nhalf")).toEqual([
    { kind: "text", text: "So:" },
    { kind: "code", text: "half" },
  ]);
  expect(proseBlocks("\n\n")).toEqual([]);
});

it("starts a list at the number it was given", () => {
  expect(proseBlocks("3. Third")).toEqual([
    { kind: "list", ordered: true, start: 3, items: ["Third"] },
  ]);
});
