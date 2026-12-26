import { memo, type ReactNode, useMemo } from "react";
import { LinkedText } from "../cards/LinkedText";

/**
 * A main session's reply as prose: paragraphs, lists, headings, tables, fenced
 * code, bold and inline code, drawn as elements and never as markup, with every
 * address and recorded task key a link as in a card's thread. Anything else
 * a model writes stays the characters it wrote. A fence still being written
 * draws as code from its first line.
 */

type Block =
  | { kind: "text"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "code"; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: string[] }
  | { kind: "table"; align: Align[]; head: string[]; rows: string[][] };

type Align = "start" | "center" | "end";

const FENCE = /^\s*```/;
const HEADING = /^#{1,6}\s+(.*)$/;
const ITEM = /^\s*(?:[-*•]|(\d{1,4})[.)])\s+(.*)$/;
/** The line under a table's headings: dashes for each column, with a colon at the side it leans to. */
const RULE_CELL = /^(:?)-+(:?)$/;

/** A table line's cells: a `|` parts them, and `\\|` is a bar in a cell's own words. */
function cells(line: string): string[] {
  const inner = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

/** How each column leans, when this line is the one under a table's headings. */
function tableRule(line: string): Align[] | undefined {
  if (!line.includes("|")) return undefined;
  const align: Align[] = [];
  for (const cell of cells(line)) {
    const sides = RULE_CELL.exec(cell);
    if (!sides) return undefined;
    align.push(sides[2] ? (sides[1] ? "center" : "end") : "start");
  }
  return align;
}

/** Takes the headings off the end of the words before a table's rule, when they fit its columns. */
function takeHead(blocks: Block[], open: Block | null, columns: number): string[] | undefined {
  if (open?.kind !== "text" && open?.kind !== "list") return undefined;
  const words = open.kind === "text" ? open.text : (open.items.at(-1) ?? "");
  const cut = words.lastIndexOf("\n");
  // An item's own first line is the item, never a table's headings.
  if (open.kind === "list" && cut < 0) return undefined;
  const line = words.slice(cut + 1);
  const head = cells(line);
  if (!line.includes("|") || head.length !== columns) return undefined;
  if (open.kind === "list") open.items[open.items.length - 1] = words.slice(0, cut);
  else if (cut < 0) blocks.pop();
  else open.text = words.slice(0, cut);
  return head;
}

export function proseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  let fenced = false;
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  for (const line of lines) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      open = fenced ? { kind: "code", text: "" } : null;
      if (open) blocks.push(open);
      continue;
    }
    if (fenced && open?.kind === "code") {
      open.text += open.text ? `\n${line}` : line;
      continue;
    }
    if (!line.trim()) {
      open = null;
      continue;
    }
    if (open?.kind === "table" && line.includes("|")) {
      const row = cells(line);
      open.rows.push(open.head.map((_, column) => row[column] ?? ""));
      continue;
    }
    const align = tableRule(line);
    const head: string[] | undefined = align && takeHead(blocks, open, align.length);
    if (align && head) {
      open = { kind: "table", align, head, rows: [] };
      blocks.push(open);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", text: heading[1] ?? "" });
      open = null;
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const ordered = item[1] !== undefined;
      const last = blocks.at(-1);
      // A blank line between two items of one list leaves it one list.
      const list: Block & { kind: "list" } =
        last?.kind === "list" && last.ordered === ordered
          ? last
          : { kind: "list", ordered, start: Number(item[1] ?? 1), items: [] };
      if (list !== last) blocks.push(list);
      list.items.push(item[2] ?? "");
      open = list;
      continue;
    }
    if (open?.kind === "list") {
      open.items[open.items.length - 1] += `\n${line.trim()}`;
    } else if (open?.kind === "text") {
      open.text += `\n${line}`;
    } else {
      open = { kind: "text", text: line };
      blocks.push(open);
    }
  }
  return blocks;
}

/** Bold and inline code; the rest linked. */
function inline(text: string): ReactNode[] {
  let at = 0;
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((part) => {
    const key = at;
    at += part.length;
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`"))
      return <code key={key}>{part.slice(1, -1)}</code>;
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**"))
      return (
        <strong key={key}>
          <LinkedText text={part.slice(2, -2)} />
        </strong>
      );
    return part ? <LinkedText key={key} text={part} /> : null;
  });
}

function Table({ block }: { block: Extract<Block, { kind: "table" }> }) {
  // Rows and columns only ever grow at the end, so each keeps its place.
  const cell = (Cell: "th" | "td", text: string, column: number) => (
    <Cell
      key={column}
      style={{ textAlign: block.align[column] }}
      {...(Cell === "th" ? { scope: "col" } : {})}
    >
      {inline(text)}
    </Cell>
  );
  return (
    <div className="home-prose-table">
      <table>
        <thead>
          <tr>{block.head.map((text, column) => cell("th", text, column))}</tr>
        </thead>
        <tbody>
          {block.rows.map((row, index) => {
            const key = index;
            return <tr key={key}>{row.map((text, column) => cell("td", text, column))}</tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

export const Prose = memo(function Prose({ text }: { text: string }) {
  const blocks = useMemo(() => proseBlocks(text), [text]);
  return (
    <div className="home-prose" data-home-prose="">
      {blocks.map((block, index) => {
        // Words only ever grow at the end, so a block keeps its place.
        const key = index;
        if (block.kind === "code") return <pre key={key}>{block.text}</pre>;
        if (block.kind === "heading")
          return (
            <p key={key} className="home-prose-heading">
              {inline(block.text)}
            </p>
          );
        if (block.kind === "table") return <Table key={key} block={block} />;
        if (block.kind === "text") return <p key={key}>{inline(block.text)}</p>;
        const items = block.items.map((item, itemIndex) => {
          const itemKey = itemIndex;
          return <li key={itemKey}>{inline(item)}</li>;
        });
        return block.ordered ? (
          <ol key={key} start={block.start}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        );
      })}
    </div>
  );
});
