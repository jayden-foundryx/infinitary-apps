import { randomUUID } from "node:crypto";
import type { MainSessionSend, MainSessionSendResult } from "@shared/mainSession";
import { type FileReferenceComputer, keepFiles, keepImages } from "../attachments";
import { type MessageFile, withPastedFiles } from "../overflow";
import type { MainSessions } from "./mainSessions";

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
  return sessions.send({
    id: message.id,
    text,
    served,
    attached: [...pictures, ...kept].map((file) => file.name),
    kept: { pictures, files: kept.map(({ name, path }) => ({ name, path })) },
  });
}
