import { randomUUID } from "node:crypto";
import { CARD_ANSWERS_MAX_BYTES, CARD_ANSWERS_TOO_LONG, cardAnswersBytes } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type {
  MainSessionCardReply,
  MainSessionCardReplyResult,
  MainSessionSend,
  MainSessionSendResult,
} from "@shared/mainSession";
import { type FileReferenceComputer, keepFiles, keepImages } from "../attachments";
import { type MessageFile, withPastedFiles } from "../overflow";
import type { MainSessionMessage, MainSessions } from "./mainSessions";

/**
 * The captain's message to a main session, its attachments kept as the
 * first mate's are (`prepareComposerTurn`). A main session reads files
 * itself, so its copy names where each one stands.
 */
export function sendToMainSession(
  sessions: MainSessions,
  message: MainSessionSend,
  sourceComputer: FileReferenceComputer | undefined,
): MainSessionSendResult {
  const text = message.text.trim();
  // Refused before anything is copied.
  if (!sessions.knows(message.id))
    return sessions.send({
      id: message.id,
      text,
      served: text,
      attached: [],
      kept: { pictures: [], files: [] },
    });
  return sessions.send({ id: message.id, ...keptMessage(text, message, sourceComputer) });
}

/**
 * The captain's reply on a card, which goes to the main session the card
 * stands in (docs/main-sessions.md, "Cards"): the card's author hears
 * nothing of it until the session passes it on, except that an approved
 * merge holds.
 */
export function replyInMainSession(
  sessions: MainSessions,
  reply: MainSessionCardReply,
  sourceComputer: FileReferenceComputer | undefined,
): MainSessionCardReplyResult {
  const text = (reply.text ?? "").trim();
  const card = sessions.cardToReplyOn(reply.cardId);
  if (!card) return { ok: false, text: m.mainSessionCardGone() };
  if (reply.answers && cardAnswersBytes(reply.answers) > CARD_ANSWERS_MAX_BYTES)
    return { ok: false, text: CARD_ANSWERS_TOO_LONG };
  return sessions.replyOn(card, {
    ...keptMessage(text, reply, sourceComputer),
    ...(reply.notes?.length ? { notes: reply.notes } : {}),
    ...(reply.answers?.length ? { answers: reply.answers } : {}),
  });
}

function keptMessage(
  text: string,
  message: Pick<MainSessionSend, "files" | "attachedFiles" | "images">,
  sourceComputer: FileReferenceComputer | undefined,
): Omit<MainSessionMessage, "id" | "about"> {
  const pasted: MessageFile[] = [];
  const words = withPastedFiles(text, message.files, pasted);
  const files = message.attachedFiles?.length
    ? keepFiles(randomUUID(), message.attachedFiles, sourceComputer)
    : [];
  const pictures = message.images?.length ? keepImages(randomUUID(), message.images) : [];
  const served = [
    words,
    // i18n-exempt: served only to the main session's model
    ...files.map((file) =>
      file.kind === "reference"
        ? `[attached file: ${file.name}, which stays on the captain's computer ${file.computer} at ${file.path}; you may not reach it]`
        : `[attached file: ${file.name}, kept at ${file.path}]`,
    ),
    // i18n-exempt: served only to the main session's model
    ...(pictures.length > 0
      ? [`[${pictures.length} attached: ${pictures.map((p) => p.name).join(", ")}]`]
      : []),
  ]
    .filter(Boolean)
    .join("\n\n");
  const kept = [...pasted, ...files];
  return {
    text,
    served,
    attached: [...pictures, ...kept].map((file) => file.name),
    kept: {
      pictures,
      files: kept.map((file) => ({ ...file })),
    },
  };
}
