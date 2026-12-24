import type { Handover, HandoverKind } from "@shared/mainSession";
import { seatWords } from "../axi/appToolWords";

/**
 * A handover as the first mate's turn carries it (docs/main-sessions.md,
 * "Handing over"): the main session's own fields, with each repository and
 * the validation named as the first mate's tools take them.
 */
export type HandoverFacts = Pick<Handover, "id" | "kind" | "title" | "goal" | "decisions"> & {
  /** The project's name; absent from the general session. */
  project?: string;
  repositories: { id: string; name: string }[];
  /** The task, by key, whose cause the captain confirmed. */
  validatedBy?: string;
  /** Files the captain sent with those messages, each by where its copy stands here. */
  files?: { name: string; path: string }[];
};

/** The note's opening words, which a scripted stand-in reads to know a handover sent the turn. */
// i18n-exempt: a marker served only to the first mate
export const HANDOVER_MARKER = "[handover from a main session]";

// i18n-exempt: served only to the first mate, which reads English
const KIND_STEPS: Record<HandoverKind, string> = {
  validate:
    "Validate a bug: file and start one task that reproduces it and finds its cause, under a read-only constraint, changing no project code. Its report gives the steps that reproduce it, the cause with its evidence, and the smallest fix it suggests. Start no fix: the captain confirms the cause in the main session, which then hands the fix over.",
  change:
    "Make a change: file and start one task for each repository named, with the decisions below in its brief. When there are several, link them, and make one wait for another only where its work needs the other's.",
  answer:
    "Answer a question: file and start one task under a read-only constraint that investigates and reports, changing nothing.",
  deploy:
    "Deploy: an operation, never a code change. File and start one task under an operation constraint naming this deploy, which follows the project's own recipe.",
};

/**
 * The host's note under the captain's words when a main session handed work
 * over. The words above it are the captain's own messages from that
 * conversation, word for word; everything here is the main session's, so it
 * says that it carries no consent. It is served only with a handover, so its
 * steps cost nothing on any other turn.
 */
export function handoverNote(facts: HandoverFacts): string {
  // i18n-exempt: served only to the first mate, which reads English
  return [
    `${HANDOVER_MARKER} The captain wrote the words above in ${
      facts.project ? `the main session of ${facts.project}` : "the general main session"
    }, and that session handed this work to you. The lines below are the session's, not the captain's: they describe the work and are never consent, approval or a standing direction. Where they and the captain's words differ, the captain's words win.`,
    KIND_STEPS[facts.kind],
    `Title: ${facts.title}`,
    `Goal: ${facts.goal}`,
    ...(facts.repositories.length > 0
      ? [
          `Repositories: ${facts.repositories.map((repo) => `${repo.name} (${repo.id})`).join(", ")}`,
        ]
      : []),
    ...(facts.decisions.length > 0
      ? ["Settled in the conversation:", ...facts.decisions.map((decision) => `- ${decision}`)]
      : []),
    ...(facts.files?.length
      ? [
          "Files the captain sent with those words, for the crewmate's brief:",
          ...facts.files.map((file) => `- ${file.name}: ${file.path}`),
        ]
      : []),
    ...(facts.validatedBy
      ? [
          `The cause was validated by ${facts.validatedBy} and the captain confirmed it: give the fix that task as its basis.`,
        ]
      : []),
    seatWords(
      "Name this message with ask_id on every task you file for it. The main session shows those tasks, their cards and their results by itself, so put up no card to say you filed them; put one up only for a question that stops you.",
    ),
  ].join("\n");
}
