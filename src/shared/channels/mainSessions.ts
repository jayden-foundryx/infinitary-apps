import { z } from "zod";
import {
  mainSessionCardReplyResultSchema,
  mainSessionCardReplySchema,
  mainSessionIdSchema,
  mainSessionPageSchema,
  mainSessionReadRequestSchema,
  mainSessionSendResultSchema,
  mainSessionSendSchema,
  mainSessionSummarySchema,
} from "../mainSession";
import { type ChannelDeclaration, okSchema } from "./common";

const named = z.object({ id: mainSessionIdSchema.max(64) });

/** The captain's conversations, one per project and a general one (docs/main-sessions.md). */
export const mainSessionChannels = {
  // Every main session: the general one first, then one for each project.
  "inf:main-sessions:list": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.array(mainSessionSummarySchema),
  },
  // One page of a conversation, oldest first: the newest entries, or those
  // just before the entry a view already holds.
  "inf:main-sessions:read": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([mainSessionReadRequestSchema]),
    response: mainSessionPageSchema,
  },
  // The captain's message, kept before the answer: a session at work takes
  // it into its running turn, and a paused one keeps it.
  "inf:main-sessions:send": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mainSessionSendSchema]),
    response: mainSessionSendResultSchema,
  },
  // The captain's reply on a card, which goes to the main session the card
  // stands in and never to its author (docs/main-sessions.md, "Cards").
  "inf:main-sessions:card-reply": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mainSessionCardReplySchema]),
    response: mainSessionCardReplyResultSchema,
  },
  // The captain read the conversation to its end.
  "inf:main-sessions:mark-read": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([named]),
    response: okSchema,
  },
  // Cuts the reply being written; work already handed over goes on.
  "inf:main-sessions:stop": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([named]),
    response: okSchema,
  },
} as const satisfies Record<string, ChannelDeclaration>;
