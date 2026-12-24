import { z } from "zod";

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

/** One entry of a main session's conversation, oldest first. */
export const mainSessionEntrySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("captain"), id: z.string(), at: z.number(), text: z.string() }),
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
  /** A card of a task this session handed over; its actions go to the task itself. */
  z.object({ type: z.literal("card"), id: z.string(), at: z.number(), cardId: z.string() }),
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
  /** Entries that arrived since the captain last read it. */
  unread: z.number().int().nonnegative(),
});
export type MainSessionSummary = z.infer<typeof mainSessionSummarySchema>;
