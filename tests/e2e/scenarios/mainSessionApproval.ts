import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/** The captain's ask that a main session answers with one shell command, and what it says at each step. */
export const COUNT_PROMPT = "count the harbor lanterns in your scratch folder";
export const COUNT_COMMAND = "echo lantern >> lanterns.txt; wc -l < lanterns.txt";
export const WAITING_REPLY = "The count waits for your answer on the card.";
export const COUNTED_REPLY = "The lanterns are counted.";
export const LEFT_REPLY = "I left the count alone.";

/** What each run of the command gave back, in order: the stand-in runs in the journey's own process. */
export const countResults: string[] = [];

/**
 * A main session whose command the captain's approval mode stops
 * (docs/main-sessions.md, "Approvals in the conversation"): it says what
 * waits, runs the same command again on the captain's yes, and stops at a no.
 */
export function mainSessionApproval(): Scenario {
  countResults.length = 0;
  return () =>
    ({ body, latestUserTail, hasToolResults }) => {
      if (!body.includes("You are a main session in Infinitary")) return undefined;
      if (hasToolResults) {
        const result = sinceLastUser(body).results.join("\n");
        countResults.push(result);
        return { text: result.includes("it did not run") ? WAITING_REPLY : COUNTED_REPLY };
      }
      if (latestUserTail.includes("The captain answered not now")) return { text: LEFT_REPLY };
      if (!latestUserTail.includes(COUNT_PROMPT) && !latestUserTail.includes("[approval]"))
        return undefined;
      return { calls: [{ name: "bash", args: { command: COUNT_COMMAND } }] };
    };
}
