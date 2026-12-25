import { z } from "zod";
import {
  mainSessionAutomationSchema,
  mainSessionCardReplyResultSchema,
  mainSessionCardReplySchema,
  mainSessionCreateSchema,
  mainSessionEditResultSchema,
  mainSessionEditSchema,
  mainSessionIdSchema,
  mainSessionPageSchema,
  mainSessionReadRequestSchema,
  mainSessionSendResultSchema,
  mainSessionSendSchema,
  mainSessionSummarySchema,
  mainSessionUsageSchema,
} from "../mainSession";
import { type ChannelDeclaration, okSchema } from "./common";

const named = z.object({ id: mainSessionIdSchema.max(64) });

/** The captain's sessions (docs/main-sessions.md). */
export const mainSessionChannels = {
  // Every session: the general one first, then the captain's own, newest first,
  // the archived ones among them.
  "inf:main-sessions:list": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.array(mainSessionSummarySchema),
  },
  // Makes a session over the repositories the captain chose, or over none.
  "inf:main-sessions:create": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mainSessionCreateSchema]),
    response: mainSessionEditResultSchema,
  },
  // Renames a session, changes its repositories, archives it or brings it
  // back. The conversation stays; the general session takes none of it.
  "inf:main-sessions:edit": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mainSessionEditSchema]),
    response: mainSessionEditResultSchema,
  },
  // The tasks a session's handovers made, by id: what its board shows.
  "inf:main-sessions:tasks": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([named]),
    response: z.array(z.string()),
  },
  // A session's tokens on each of the last seven local days, added up from
  // the usage ledger (docs/usage.md, "A session's tokens").
  "inf:main-sessions:usage": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([named]),
    response: mainSessionUsageSchema,
  },
  // Which session each automation rule's cards go to, where one was named.
  "inf:main-sessions:automations": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: z.array(mainSessionAutomationSchema),
  },
  // Names the session a rule's new cards go to; null leaves them to General.
  "inf:main-sessions:automation-session": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mainSessionAutomationSchema]),
    response: okSchema,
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
