import { memo, type ReactNode, useMemo } from "react";
import { LinkedText } from "../cards/LinkedText";

/**
 * A main session's reply as prose: paragraphs, lists, headings, fenced code,
 * bold and inline code, drawn as elements and never as markup, with every
 * address and recorded task key a link as in a card's thread. Anything else
 * a model writes stays the characters it wrote. A fence still being written
 * draws as code from its first line.
 */

type Block =
  | { kind: "text"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "code"; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: string[] };

const FENCE = /^\s*```/;
const HEADING = /^#{1,6}\s+(.*)$/;
const ITEM = /^\s*(?:[-*•]|(\d{1,4})[.)])\s+(.*)$/;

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
