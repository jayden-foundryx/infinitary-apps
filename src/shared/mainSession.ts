import { z } from "zod";
import { cardNotesSchema } from "./cardNotes";
import { CONVERSE_TEXT_MAX_CHARS, cardAnswersSchema } from "./cards";
import { pastedFilesSchema } from "./composer";
import { messageFilesSchema, messagePicturesSchema } from "./pictureSets";

/**
 * The main session: the captain's own conversation about one project, where
 * ideas are discussed and tried before any of them becomes a task
 * (STRATEGY.md, "One main session per project"). The first mate stays behind
 * it: a handover becomes tasks there, and each result comes back to the
 * session that handed it over.
 *
 * These are the shapes the core and every view share. A project holds one
 * main session; `GENERAL_MAIN_SESSION` is the one for work with no project.
 */
export const GENERAL_MAIN_SESSION = "general";

/** A project's id, or `GENERAL_MAIN_SESSION`. */
export const mainSessionIdSchema = z.string().min(1);

/** What a handover asks the crew for. */
export const handoverKindSchema = z.enum([
  /** Reproduce a bug and find its cause, changing nothing in the project. */
  "validate",
  /** Make a change; after a validation, `validatedBy` names the task that proved the cause. */
  "change",
  /** Answer a question or investigate, changing nothing. */
  "answer",
  /** Carry out a deploy by the project's recipe. */
  "deploy",
]);
export type HandoverKind = z.infer<typeof handoverKindSchema>;

/** One piece of work a main session hands to the first mate. */
export const handoverSchema = z.object({
  id: z.string().min(1),
  sessionId: mainSessionIdSchema,
  kind: handoverKindSchema,
  title: z.string().min(1),
  /** One plain sentence: only the asked-for outcome. */
  goal: z.string().min(1),
  /** The captain's own words, verbatim; they outrank every other field. */
  captainWords: z.string().min(1),
  /** What the conversation settled: decisions made and options turned down. */
  decisions: z.array(z.string()).default([]),
  /** The repositories it touches; each becomes a task of its own. */
  repoIds: z.array(z.string()).default([]),
  /** For a fix: the validation task whose cause the captain confirmed. */
  validatedBy: z.string().optional(),
});
export type Handover = z.infer<typeof handoverSchema>;

/** The card one of the captain's messages is about, as it stood when they wrote. */
export const aboutCardSchema = z.object({
  cardId: z.string(),
  title: z.string(),
  /** The version they wrote under (`Card.offerId`). */
  offerId: z.string().optional(),
  /** What they pointed at on it, and picked in it, which left with the message. */
  notes: cardNotesSchema.optional(),
  answers: cardAnswersSchema.optional(),
});
export type AboutCard = z.infer<typeof aboutCardSchema>;

/** One time the session gave a message to a card's author. */
export const passedOnSchema = z.object({
  cardId: z.string(),
  title: z.string(),
  to: z.enum(["crewmate", "firstmate"]),
  /** The number of the line it became in the card's thread. */
  line: z.number().int(),
  at: z.number(),
  /** The session's own explanation, sent apart from the captain's words. */
  note: z.string().optional(),
  /** `ended`: the card closed, or the message could not be delivered, before an answer. */
  state: z.enum(["waiting", "answered", "ended"]),
});
export type PassedOn = z.infer<typeof passedOnSchema>;

/** One entry of a main session's conversation, oldest first. */
export const mainSessionEntrySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("captain"),
    id: z.string(),
    at: z.number(),
    text: z.string(),
    /** The names of the pictures and files sent with it, or a picture's number when it had none. */
    attached: z.array(z.string()).optional(),
    /** The card it is a reply on; `text` is then only what they typed. */
    about: aboutCardSchema.optional(),
    /** The card authors it was passed on to. */
    passed: z.array(passedOnSchema).optional(),
  }),
  z.object({
    type: z.literal("reply"),
    id: z.string(),
    at: z.number(),
    text: z.string(),
    /** Still being written. */
    streaming: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("handover"),
    id: z.string(),
    at: z.number(),
    handover: handoverSchema,
    /** The tasks the first mate made of it, once it has. */
    taskIds: z.array(z.string()),
  }),
  /** A card of this project's work; its actions go to the work itself. */
  z.object({
    type: z.literal("card"),
    id: z.string(),
    at: z.number(),
    cardId: z.string(),
    /** The opening of the card this entry is about: a card that ended and opened again has another. */
    lifecycleId: z.string().optional(),
  }),
  z.object({
    type: z.literal("result"),
    id: z.string(),
    at: z.number(),
    taskId: z.string(),
    outcome: z.enum(["done", "dropped", "failed"]),
  }),
]);
export type MainSessionEntry = z.infer<typeof mainSessionEntrySchema>;

/** One main session as a list draws it. */
export const mainSessionSummarySchema = z.object({
  id: mainSessionIdSchema,
  /** The project's name; absent for the general one, whose name is the view's own word. */
  name: z.string().optional(),
  state: z.enum(["idle", "working", "paused"]),
  /** What arrived since the captain last read it; cards that came one after another count once. */
  unread: z.number().int().nonnegative(),
  /** With `paused`: why, in a sentence the view shows as it is. */
  why: z.string().optional(),
  /** This home takes a reply on a card into its main session (`inf:main-sessions:card-reply`). */
  takesCards: z.literal(true).optional(),
});
export type MainSessionSummary = z.infer<typeof mainSessionSummarySchema>;

/** The most entries one read of a conversation answers. */
export const MAIN_SESSION_PAGE_MAX = 200;

/** One page of a main session's conversation: the newest entries, or those just before `before`. */
export const mainSessionReadRequestSchema = z.object({
  id: mainSessionIdSchema.max(64),
  /** The oldest entry a view already holds, by its id. */
  before: z.string().min(1).max(128).optional(),
  limit: z.number().int().min(1).max(MAIN_SESSION_PAGE_MAX),
});
export type MainSessionReadRequest = z.infer<typeof mainSessionReadRequestSchema>;

export const mainSessionPageSchema = z.object({
  /** Oldest first. */
  entries: z.array(mainSessionEntrySchema),
  /** Older entries stand before these. */
  hasMore: z.boolean(),
});
export type MainSessionPage = z.infer<typeof mainSessionPageSchema>;

/** One message of the captain's, with attachments as `inf:converse` takes them. */
export const mainSessionSendSchema = z.object({
  id: mainSessionIdSchema.max(64),
  text: z.string().max(CONVERSE_TEXT_MAX_CHARS),
  files: pastedFilesSchema.optional(),
  attachedFiles: messageFilesSchema.optional(),
  images: messagePicturesSchema.optional(),
});
export type MainSessionSend = z.infer<typeof mainSessionSendSchema>;

/** A send that was kept, or why it was not, in words a view shows as they are. */
export const mainSessionSendResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), text: z.string().min(1) }),
]);
export type MainSessionSendResult = z.infer<typeof mainSessionSendResultSchema>;

/** The captain's reply on a card, as `inf:cards:reply` takes one. */
export const mainSessionCardReplySchema = z.object({
  cardId: z.string().min(1).max(200),
  text: z.string().max(CONVERSE_TEXT_MAX_CHARS).optional(),
  files: pastedFilesSchema.optional(),
  attachedFiles: messageFilesSchema.optional(),
  images: messagePicturesSchema.optional(),
  answers: cardAnswersSchema.optional(),
  notes: cardNotesSchema.optional(),
});
export type MainSessionCardReply = z.infer<typeof mainSessionCardReplySchema>;

/** Where the reply went, or why it was not kept, in words a view shows as they are. */
export const mainSessionCardReplyResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), session: mainSessionIdSchema }),
  z.object({ ok: z.literal(false), text: z.string().min(1) }),
]);
export type MainSessionCardReplyResult = z.infer<typeof mainSessionCardReplyResultSchema>;

/** What changed in one session: its summary now, and each entry to add, or to replace by its id. */
export const mainSessionChangeSchema = z.object({
  summary: mainSessionSummarySchema,
  entries: z.array(mainSessionEntrySchema),
});
export type MainSessionChange = z.infer<typeof mainSessionChangeSchema>;
