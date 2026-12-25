import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { CARD_REPLY_MAX_CHARS, onStage } from "@shared/cards";
import { loadImages } from "../attachments";
import { firstmateCardProjects } from "../orchestrator/cardProjects";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { MessageFile } from "../overflow";
import type { TaskService } from "../tasks/taskService";
import type { MainSessionCardStack } from "./cards";
import type { KeptFile } from "./store";

/**
 * The card stack as the main sessions reach it (docs/main-sessions.md,
 * "Cards"): reads of the stack and the record, and the one way words go to a
 * card's author, which is the reply every view has always sent.
 */
export function mainSessionCardStack(
  supervisor: Pick<CrewSupervisor, "cards" | "cardActions">,
  tasks: Pick<TaskService, "get" | "resolve" | "capture">,
): MainSessionCardStack {
  const { cards, cardActions } = supervisor;
  const shown = () =>
    cards.snapshot().filter((card) => onStage(card) && !cards.runs.showing(card.id));
  return {
    shown,
    find: (id) => cards.shown(id) ?? cards.get(id) ?? cards.ended.get(id),
    isOpen: (id) => cards.get(id) !== undefined,
    holder: (id) => cards.runs.showing(id),
    projects: (card) => {
      const about = [card.id, ...cards.runs.listedIn(card.id)].flatMap((id) => cards.get(id) ?? []);
      return about.flatMap((each) => {
        const project = each.taskId ? tasks.get(each.taskId)?.projectId : undefined;
        return [
          ...(project ? [project] : []),
          ...(firstmateCardProjects(tasks, each) ?? []).map((one) => one.projectId),
        ];
      });
    },
    read: (id) => cards.threads.cardRead(id),
    messages: (id) => cards.messages(id),
    ending: (id) => cards.past(id)?.ending,
    firstmateAnswers: (card) => cardActions.firstmateAnswers(card),
    load: async (kept) => {
      const files = await Promise.all(kept.files.map(asMessageFile));
      const text = await Promise.all(
        files
          .filter((file) => file.kind === "text")
          .map(async (file) => ({
            text: await readFile(file.path, "utf8"),
            ...("pasted" in file && file.pasted ? {} : { name: file.name }),
          })),
      );
      return {
        pictures: kept.pictures,
        text,
        files: files.filter((file) => file.kind !== "text"),
      };
    },
    passOn: (card, words, failed) => {
      const text = [...words.kept.text];
      // Words written in the conversation may be longer than a card's reply: they go as a file, whole.
      const long = words.words.length > CARD_REPLY_MAX_CHARS;
      if (long) text.unshift({ text: words.words });
      const images = loadImages(words.kept.pictures).map((image, index) => ({
        ...image,
        name: words.kept.pictures[index]?.name,
      }));
      const thread = cardActions.replyToCard(
        card.id,
        long ? "" : words.words,
        images.length > 0 ? images : undefined,
        undefined,
        words.answers,
        text.length > 0 ? text : undefined,
        words.notes,
        undefined,
        undefined,
        undefined,
        {
          facts: {
            ...(words.project ? { project: words.project } : {}),
            ...(words.note ? { note: words.note } : {}),
          },
          files: words.kept.files,
          failed,
        },
      );
      const line = thread.messages.findLast((message) => message.who === "captain");
      // i18n-exempt: never reached: the reply above wrote its line
      if (!line) throw new Error("The reply left no line on the card.");
      return line.id;
    },
    holdMerge: (card, about, words, project) =>
      cardActions.holdMergeFor(
        card,
        {
          words,
          ...(about.notes ? { notes: about.notes } : {}),
          ...(about.answers ? { answers: about.answers } : {}),
        },
        project,
      ),
  };
}

/**
 * A kept file as a message carries it, refused when its copy is gone; one
 * saved before its size and digest were is measured from that copy.
 */
async function asMessageFile(file: KeptFile): Promise<MessageFile> {
  const { name, path, kind = "file", computer, computerId, pasted } = file;
  if (kind === "reference")
    return {
      kind,
      name,
      path,
      bytes: file.bytes ?? 0,
      sha256: file.sha256 ?? "",
      computer: computer ?? "home",
      ...(computerId ? { computerId } : {}),
    };
  const copy = await readFile(path).catch(() => {
    // i18n-exempt: a refusal served only to the main session's model
    throw new Error(
      `The kept copy of ${name} is gone, so nothing was passed on. Ask the captain to send it again.`,
    );
  });
  return {
    kind,
    name,
    path,
    bytes: file.bytes ?? copy.length,
    sha256: file.sha256 ?? createHash("sha256").update(copy).digest("hex"),
    ...(pasted ? { pasted } : {}),
  };
}
