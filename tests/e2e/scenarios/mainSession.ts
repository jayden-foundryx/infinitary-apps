import type { Scenario } from "../mockProvider";

/** One line of code far wider than the conversation, and one with nowhere to break. */
const LONG_CODE = `Search every old task by its title first, and say which ones match, then ${"look again ".repeat(30)}\n${"titles/".repeat(60)}`;
/** The headings of the table in its answer. */
export const TABLE_HEADINGS = ["Where", "Folder", "What is in it"];
const TABLE = `| ${TABLE_HEADINGS.join(" | ")} |
|---|---|---|
| Live site, \`web-1\` | \`~/docker/frontend\` | \`compose.yml\`, \`update.sh\`, \`.env.local\`, \`.active_color\` |
| Test site, \`web-2\` | not confirmed | a compose file and \`update.sh\` |`;
/** The captain's question to a main session, and what it answers. */
export const DISCUSS_PROMPT = "weigh the two ways to search old tasks";
export const DISCUSS_REPLY = `Two ways to go, and the second one reads far more of each task, so it takes longer to build and longer to answer every time you search, though it also finds what a title never says:\n\n1. **Titles only.** Quick to build.\n2. **Every word.** Slower, and finds more.\n\n${TABLE}\n\n\`\`\`\n${LONG_CODE}\n\`\`\``;
/** What it says once the first mate has the work, and once the result is back. */
export const HANDED_REPLY = "Handed over. I will tell you here when it is done.";
export const RESULT_REPLY = "The search is in. Try it from the Tasks panel.";
export const HANDOVER_TITLE = "Search old tasks by title";
export const HANDOVER_GOAL = "Old tasks can be found by their title.";

/** A captain's message id as the core serves it (`src/core/mainSession/`). */
const CAPTAIN_ID = /\[captain message ([^\]\s]+)\]/g;

/**
 * A main session's model: it talks, hands the asked work over with the id of
 * the captain's own message, and tells what came of it.
 */
export function mainSession(ask: string): Scenario {
  return () =>
    ({ body, latestUserTail, hasToolResults }) => {
      if (!body.includes("You are a main session in Infinitary")) return undefined;
      if (hasToolResults) return { text: HANDED_REPLY };
      if (latestUserTail.includes("[result]")) return { text: RESULT_REPLY };
      if (latestUserTail.includes(DISCUSS_PROMPT)) return { text: DISCUSS_REPLY };
      if (!latestUserTail.includes(ask)) return undefined;
      const message = [...latestUserTail.matchAll(CAPTAIN_ID)].at(-1)?.[1];
      return {
        calls: [
          {
            name: "hand_over",
            args: {
              kind: "change",
              title: HANDOVER_TITLE,
              goal: HANDOVER_GOAL,
              messages: [message ?? "none"],
              decisions: ["Titles only for now"],
            },
          },
        ],
      };
    };
}
