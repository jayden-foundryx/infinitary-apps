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

/**
 * Intent: a table a model writes is drawn as one. Failure: its bars and
 * dashes show as text, a cell lands in another column, or a line that only
 * holds a bar turns into a table.
 */
it("reads a table with the words around it", () => {
  expect(
    proseBlocks(
      "The folders:\n| Server | Folder | Size |\n|---|:-:|--:|\n| Prod, `web-1` | `~/a\\|b` | 3 |\n| Staging | not confirmed |\nAfter.",
    ),
  ).toEqual([
    { kind: "text", text: "The folders:" },
    {
      kind: "table",
      align: ["start", "center", "end"],
      head: ["Server", "Folder", "Size"],
      rows: [
        ["Prod, `web-1`", "`~/a|b`", "3"],
        ["Staging", "not confirmed", ""],
      ],
    },
    { kind: "text", text: "After." },
  ]);
});

it("reads a table under a list's item, and one with no bars at its sides", () => {
  expect(proseBlocks("1. Servers\n   A | B\n   --- | ---\n   1 | 2")).toEqual([
    { kind: "list", ordered: true, start: 1, items: ["Servers"] },
    { kind: "table", align: ["start", "start"], head: ["A", "B"], rows: [["1", "2"]] },
  ]);
});

it("leaves bars that make no table as the words they are", () => {
  for (const text of ["run a | b", "a | b\n---", "| a | b |\n|---|", "|---|---|"])
    expect(proseBlocks(text)).toEqual([{ kind: "text", text }]);
  expect(proseBlocks("```\n| a |\n|---|\n```")).toEqual([{ kind: "code", text: "| a |\n|---|" }]);
});
