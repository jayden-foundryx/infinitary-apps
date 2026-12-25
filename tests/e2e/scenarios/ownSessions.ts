import { HANDOVER_MARKER } from "../../../src/core/orchestrator/handoverNote";
import type { Scenario } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

/** The captain's words in a session that holds three repositories, and its answers. */
export const DOUBLE_CHARGE =
  "Some customers get charged twice when the page is slow. What's going on?";
export const GUESS_REPLY =
  "I looked in all three repos. My best guess so far:\n\n**shop-web** sends the payment again if you press Pay twice, and **shop-api** has nothing that spots the repeat.\n\nI'd have the crew reproduce it before we fix anything. Shall I send it?";
export const SEND_IT = "Yes, confirm the root cause first";
export const CAUSE_TITLE = "Find the cause of the double charge";
export const CAUSE_GOAL = "The double charge's cause is known.";
export const SENT_REPLY = "Sent. I'll tell you here what they find.";

/** The crewmate's card, and the talk about it. */
export const CAUSE_CARD = "Is this the right root cause?";
export const REFUNDS = "Will this also cover refunds?";
export const REFUNDS_REPLY =
  "Not yet. Refunds go through a different path in **shop-admin**, with the same gap.\n\nI suggest two linked tasks: payments in shop-api and refunds in shop-admin. Press **Confirm** and I'll include both, or tell me to keep refunds for later.";

/** What the captain asks General about code, and the session it offers instead. */
export const ASK_GENERAL = "why is the loyalty page slow?";
export const OFFERED_NAME = "Loyalty page";
export const OFFER_REPLY = "That needs the code. I can open a session with it.";

const CAPTAIN_ID = /\[captain message ([^\]\s]+)\]/g;

/** What each session's model was told it holds, by the session's own words. */
export type OwnSessionReads = { sessions: string[] };

/**
 * A session over several repositories: it talks, hands a validation over
 * naming one of them, and answers a reply on the card its crewmate puts up;
 * General offers a session when it is asked about code.
 */
export function ownSessions(read: OwnSessionReads): Scenario {
  return () =>
    ({ body, hasToolResults, isFirstmate }) => {
      const { user, tail } = sinceLastUser(body);
      if (body.includes("You are a main session in Infinitary")) {
        if (hasToolResults)
          return { text: calledTool(tail, "offer_session") ? OFFER_REPLY : SENT_REPLY };
        read.sessions.push(user);
        if (user.includes(REFUNDS)) return { text: REFUNDS_REPLY };
        if (user.includes(DOUBLE_CHARGE)) return { text: GUESS_REPLY };
        if (user.includes(ASK_GENERAL))
          return {
            calls: [
              {
                name: "offer_session",
                args: { name: OFFERED_NAME, repositories: ["shop-web"] },
              },
            ],
          };
        if (!user.includes(SEND_IT)) return undefined;
        return {
          calls: [
            {
              name: "hand_over",
              args: {
                kind: "validate",
                title: CAUSE_TITLE,
                goal: CAUSE_GOAL,
                messages: [[...user.matchAll(CAPTAIN_ID)].at(-1)?.[1] ?? "none"],
                repositories: ["shop-api"],
              },
            },
          ],
        };
      }
      if (isFirstmate) {
        if (!user.includes(HANDOVER_MARKER)) return undefined;
        if (hasToolResults) return { text: "" };
        const repository = user.match(/Repositories: [^\n]*?\(([^)]+)\)/)?.[1] ?? "none";
        return {
          calls: [
            {
              name: "spawn_crewmate",
              args: {
                title: CAUSE_TITLE,
                goal: CAUSE_GOAL,
                user_words: SEND_IT,
                repo_id: repository,
                constraints: [{ kind: "read-only" }],
                shape: { rigor_ask: "quick" },
              },
            },
          ],
        };
      }
      if (!body.includes(`Goal: ${CAUSE_GOAL}`)) return undefined;
      if (calledTool(body, "emit_card")) return { text: "The card is up." };
      return {
        afterMs: 4_000,
        calls: [
          {
            name: "emit_card",
            args: {
              title: CAUSE_CARD,
              body: "<p>shop-api accepts the same payment twice. Suggested fix: give each payment one ID and ignore repeats.</p>",
              actions: [
                { id: "confirm", label: "Confirm, start the fix", default: true },
                { id: "no", label: "Not the cause" },
              ],
            },
          },
        ],
      };
    };
}
