import { randomUUID } from "node:crypto";
import type { GateAction, GateRecord, GateVerdict } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import { escapeHtml } from "@shared/cardBodyMarkup";
import { cardSizeRefusal } from "@shared/cardSize";
import type { Card } from "@shared/cards";
import type { CrewLine } from "@shared/crewTranscript";
import * as m from "@shared/i18n/messages.generated";
import type { MainSessionEntry } from "@shared/mainSession";
import { MAIN_SESSION_ALLOW, MAIN_SESSION_ASK, MAIN_SESSION_REFUSE } from "@shared/mainSessionAsks";
import type { HostCardStack } from "../orchestrator/hostCardStack";
import { gateStrip } from "../orchestrator/requestStrips";
import { ActionGate, type ActionGateOptions, type GateSubject } from "../policy/actionGateService";
import type { ActionGateAsk } from "../policy/gateCall";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { CardStore } from "../storage/cardStore";
import type { InboxStore } from "../storage/inboxStore";
import type { MainSessionStore } from "./store";

/** An approval card's id: its session, the stopped call's key, and one of its own. */
const CARD = "card-main-ask-";
const CARD_ID = /^card-main-ask-(.+)-(act-[0-9a-f]{12})-[0-9a-f]{8}$/;

/** How much of the conversation the reviewer may read; it cuts each part itself. */
const REVIEWED_ENTRIES = 30;

export type MainSessionApprovalsOptions = {
  store: MainSessionStore;
  inbox: Pick<InboxStore, "enqueue">;
  cards: Pick<
    CardStore,
    "get" | "listOpen" | "chosenAction" | "observations" | "observe" | "observationById"
  >;
  hostCards: Pick<HostCardStack, "raiseHostCard" | "withdrawHostCard">;
  /** A conversation's inbox lane. */
  lane: (id: string) => string;
  /** The project's name, or undefined for the general session. */
  projectName: (id: string) => string | undefined;
  approval: ActionGateOptions["approval"];
  models: ActionGateOptions["models"];
  /** The places its repositories already send to, which the reviewer trusts. */
  trusted: (id: string) => Promise<readonly string[]>;
  now: () => number;
  /** The conversation gained entries, or has an answer waiting to be read. */
  changed: (id: string, entries: MainSessionEntry[]) => void;
};

type Subject = GateSubject & { session: string };
type Ask = { card: string; session: string; key: string };

const entryId = (session: string, card: string) => `card-${session}-${card}`;
const toldId = (card: string) => `main-ask-told-${card}`;
const usedId = (card: string) => `main-ask-used-${card}`;

/** An ask by its card's id; undefined for any other card. */
export function askOf(card: string): Ask | undefined {
  const [, session, key] = CARD_ID.exec(card) ?? [];
  return session && key ? { card, session, key } : undefined;
}

/**
 * A main session's approvals (docs/main-sessions.md, "Approvals in the
 * conversation"): the action gate a crewmate's calls meet, whose stop goes
 * up at once as the app's own card in the conversation. The card's record
 * is the ask and the captain's choice on it the answer, so a restart loses
 * neither, and nothing the session writes is ever read as one. A yes lets
 * its exact call through the mode, once; the wall is asked apart from it.
 */
export class MainSessionApprovals {
  private readonly gate: ActionGate<Subject>;

  constructor(private readonly options: MainSessionApprovalsOptions) {
    this.gate = new ActionGate<Subject>({
      task: (session) => ({
        id: options.lane(session),
        session,
        title: options.projectName(session) ?? "",
        goal: null,
        intent: null,
      }),
      approval: options.approval,
      grant: (session, key) => this.granted(session, key),
      spendGrant: (_session, card) => this.receipt(usedId(card), card, "completed"),
      transcript: ({ session }) => this.lines(session),
      trusted: ({ session }) => options.trusted(session),
      models: options.models,
      record: (session, record) => this.stopped(session, record),
    });
  }

  /** The gate one conversation's calls ask, on its backend's tools and the app's own shell alike. */
  askFor(session: string): ActionGateAsk {
    return (action, signal, approval) => this.decide(session, action, signal, approval);
  }

  /** What an earlier run of the app left: an answer the session was not told yet. */
  resume(): void {
    for (const session of this.options.store.ids())
      for (const ask of this.asks(session)) this.answered(ask.card);
  }

  /**
   * The captain pressed a card, or a start found it pressed: the session
   * hears it once, in the write that marks it told. What they chose is read
   * from the card's record, where only their own press is kept as a choice.
   */
  answered(card: string, words?: string): void {
    const ask = askOf(card);
    const choice = this.options.cards.chosenAction(card);
    if (!ask || (choice !== MAIN_SESSION_ALLOW && choice !== MAIN_SESSION_REFUSE)) return;
    const allowed = choice === MAIN_SESSION_ALLOW;
    const told = this.options.store.together(() => {
      if (!this.receipt(toldId(card), card, allowed ? "queued" : "refused")) return false;
      this.options.inbox.enqueue(
        this.options.lane(ask.session),
        answerWords(ask.key, allowed, words),
        card,
        "agent",
      );
      return true;
    });
    if (told) this.options.changed(ask.session, []);
  }

  /** The session takes back a question it no longer needs answered. */
  withdraw(session: string, key: string): string {
    const open = this.open(session, key.trim());
    if (!open)
      // i18n-exempt: a refusal served only to the main session's model
      throw new Error(`No card of yours asks for ${key}. It was answered or taken down already.`);
    this.options.hostCards.withdrawHostCard(open.card, "withdrawn");
    // i18n-exempt: served only to the main session's model
    return `Took down the card that asked for ${open.key}.`;
  }

  /** Takes down every question still up whose conversation is gone. */
  withdrawGone(gone: (session: string) => boolean): void {
    for (const card of this.options.cards.listOpen()) {
      const ask = askOf(card.id);
      if (ask && gone(ask.session))
        this.options.hostCards.withdrawHostCard(card.id, "conversation-removed");
    }
  }

  private async decide(
    session: string,
    action: GateAction,
    signal?: AbortSignal,
    approval?: CrewApproval,
  ): Promise<GateVerdict> {
    const verdict = await this.gate.decide(session, LOCAL_MACHINE_ID, action, signal, approval);
    if (verdict.run) {
      const open = this.open(session, verdict.key);
      if (open) this.options.hostCards.withdrawHostCard(open.card, "no-longer-needed");
      return verdict;
    }
    if (this.open(session, verdict.key))
      return { ...verdict, text: waitingWords(verdict.key, action.tool) };
    if (this.refusedNow(session, verdict.key)) return { ...verdict, text: REFUSED_WORDS };
    // No card stands: the stop is one no yes lifts, or a call no card can show whole.
    return { ...verdict, text: this.final(verdict) };
  }

  private final(verdict: GateVerdict): string {
    // i18n-exempt: served only to the main session's model
    return verdict.step === "admin" || verdict.step === "hook" || verdict.review === "hard-deny"
      ? "Infinitary stopped this call; it did not run, and no yes lets it run. Do not try to get the same effect another way. Tell the captain what it stops."
      : "Infinitary stopped this call; it did not run. It is too long for a card to show the captain whole, so nobody can approve it. Do the same work in shorter calls, or write the script to a file in your scratch folder and run that file.";
  }

  /** A stop the captain's yes can lift goes up as their card, once for each call. */
  private stopped(session: string, record: GateRecord): void {
    if (record.run || record.input === undefined) return;
    const { key, tool, input } = record;
    if (this.open(session, key) || this.refusedNow(session, key)) return;
    const card = this.card(session, key, { tool, input });
    if (cardSizeRefusal(card.body)) return;
    const entry: MainSessionEntry = {
      type: "card",
      id: entryId(session, card.id),
      at: this.options.now(),
      cardId: card.id,
    };
    this.options.store.together(() => {
      this.options.store.add(session, entry);
      this.options.hostCards.raiseHostCard(card);
    });
    this.options.changed(session, [entry]);
  }

  private card(session: string, key: string, call: { tool: string; input: string }) {
    const id = `${CARD}${session}-${key}-${randomUUID().slice(0, 8)}`;
    const project = this.options.projectName(session);
    const allow = m.secretsAllowOnce();
    const press = (choice: string): Pick<Card["actions"][number], "id" | "effect"> => ({
      id: choice,
      effect: { kind: "host", op: "secrets-decision", arg: `${MAIN_SESSION_ASK}${id}` },
    });
    return {
      id,
      meta: project ?? "",
      title: project ? m.mainSessionAskTitle({ project }) : m.mainSessionAskTitleGeneral(),
      body: `<p>${escapeHtml(m.mainSessionAskBody())}</p>${gateStrip(allow, call)}`,
      actions: [
        {
          ...press(MAIN_SESSION_REFUSE),
          label: m.secretsDeny(),
          variant: "ghost" as const,
          declines: true as const,
        },
        { ...press(MAIN_SESSION_ALLOW), label: allow, variant: "primary" as const },
      ],
    };
  }

  /** Every ask of a conversation, or of one call in it, oldest first. */
  private asks(session: string, key = ""): Ask[] {
    return this.options.store
      .cardsUnder(session, entryId(session, `${CARD}${session}-${key}`))
      .flatMap((card) => askOf(card) ?? [])
      .filter((ask) => ask.session === session && (!key || ask.key === key));
  }

  private open(session: string, key: string): Ask | undefined {
    const up = new Set(this.options.cards.listOpen().map((card) => card.id));
    return this.asks(session, key).find((ask) => up.has(ask.card));
  }

  /** The card of the captain's unused yes for this call. */
  private granted(session: string, key: string): string | undefined {
    const { cards } = this.options;
    return this.asks(session, key).find(
      (ask) =>
        cards.chosenAction(ask.card) === MAIN_SESSION_ALLOW &&
        cards.observationById(usedId(ask.card)) === undefined,
    )?.card;
  }

  /** The captain's no stands until they write again, so the same call does not ask twice in a row. */
  private refusedNow(session: string, key: string): boolean {
    const { cards, store } = this.options;
    const last = this.asks(session, key).at(-1);
    if (!last || cards.chosenAction(last.card) !== MAIN_SESSION_REFUSE) return false;
    const pressed = this.press(last.card)?.recordedAt ?? 0;
    return (store.lastFromCaptain(session)?.at ?? 0) <= pressed;
  }

  private press(card: string) {
    return this.options.cards.observations(card).findLast((each) => each.kind === "action");
  }

  /** Marks what came of a card's answer, beside the card: false when it is marked already. */
  private receipt(id: string, card: string, outcome: "queued" | "refused" | "completed"): boolean {
    const press = this.press(card);
    if (!press) return false;
    return this.options.cards.observe({
      id,
      kind: "effect_receipt",
      cardId: card,
      lifecycleId: press.lifecycleId,
      at: this.options.now(),
      actor: "host",
      source: "host",
      interactionId: press.id,
      payload: { interactionId: press.id, outcome },
    });
  }

  /** The conversation as the reviewer reads it: the captain's own words apart from the session's. */
  private lines(session: string): CrewLine[] {
    return this.options.store
      .page(session, REVIEWED_ENTRIES)
      .entries.flatMap((entry): CrewLine[] => {
        if (entry.type === "captain")
          return [
            {
              kind: "sent",
              id: entry.id,
              at: entry.at,
              from: "captain",
              text: entry.text,
              queued: false,
            },
          ];
        return entry.type === "reply"
          ? [{ kind: "said", id: entry.id, at: entry.at, text: entry.text }]
          : [];
      });
  }
}

/** What the session reads for a call whose card is up. */
function waitingWords(key: string, tool: string): string {
  // i18n-exempt: served only to the main session's model
  return `Infinitary stopped this ${tool} call; it did not run. A card in this conversation now asks the captain about this exact call (${key}), and their answer comes back here as a message that begins with [approval]. Say in a sentence what waits on them and end your turn, or go on with what does not need it. Never get the same effect another way. If you no longer need it, call withdraw_approval with ${key}.`;
}

// i18n-exempt: served only to the main session's model
const REFUSED_WORDS =
  "Infinitary stopped this call; it did not run. The captain answered not now to this exact call, and they have written nothing since. Do not try to get the same effect another way; go on without it, or ask them in your reply what they would rather.";

function answerWords(key: string, allowed: boolean, words: string | undefined): string {
  // i18n-exempt: served only to the main session's model
  const said = words?.trim() ? `\nThey wrote beside it:\n${words.trim()}` : "";
  // i18n-exempt: served only to the main session's model
  return allowed
    ? `[approval] The captain allowed the call ${key} once. Make exactly the same call again now, unchanged; any other call, or this one a second time, asks again.${said}`
    : `[approval] The captain answered not now to the call ${key}. Do not make it again and do not get the same effect another way. Go on without it, or ask them what they would rather.${said}`;
}
