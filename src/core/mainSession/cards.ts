import { randomBytes } from "node:crypto";
import { cardReplyText } from "@shared/cardAnswerLines";
import { noteTexts } from "@shared/cardNotes";
import type { Card, CardMessage } from "@shared/cards";
import {
  type AboutCard,
  GENERAL_MAIN_SESSION,
  type MainSessionEntry,
  type PassedOn,
} from "@shared/mainSession";
import { fencedAnswer } from "@shared/outsideData";
import { cutText } from "@shared/textCut";
import type { CardRead } from "../orchestrator/cardThreads";
import type { MessageFile } from "../overflow";
import type { InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import { askOf } from "./approvals";
import type { CaptainEntry, KeptWith, MainSessionStore } from "./store";

/** The label a card's words, its task's brief and its report carry when a main session reads them. */
export const CARD_DATA_LABEL = "card-data";
const FENCE_BYTES = 8;
/** The most of a card, a brief and a report a reply brings; `read_card` and `handed_over` read the rest. */
const CARD_MAX = 24_000;
const BRIEF_MAX = 8_000;
const REPORT_MAX = 12_000;

type CardEntry = Extract<MainSessionEntry, { type: "card" }>;

/** What came with the captain's messages, read from its kept copies. */
export type LoadedWith = {
  pictures: KeptWith["pictures"];
  text: { text: string; name?: string }[];
  files: MessageFile[];
};

/** What a main session passes on to a card's author. */
export type PassOnWords = {
  /** The captain's own words, verbatim. */
  words: string;
  notes?: AboutCard["notes"];
  answers?: AboutCard["answers"];
  kept: LoadedWith;
  /** The session's name; absent for General. */
  session?: string;
  note?: string;
};

/** The card stack as the main sessions reach it (`cardStack.ts`). */
export type MainSessionCardStack = {
  /** The cards the captain's screen shows, without those an automation rule's card lists. */
  shown(): Card[];
  /** An open card, or one that ended and still stands on the captain's screen. */
  find(id: string): Card | undefined;
  isOpen(id: string): boolean;
  /** The rule's card that lists this one in its place. */
  holder(id: string): string | undefined;
  /** The automation rule the card came from: its own card, or one on work a run of it started. */
  rule(card: Card): string | undefined;
  read(id: string): CardRead | undefined;
  messages(id: string): CardMessage[];
  /** When and how a closed card ended. */
  ending(id: string): { how: string; at: number } | undefined;
  /** Whether the first mate answers a reply on it, rather than a crewmate. */
  firstmateAnswers(card: Card): boolean;
  /** Reads what came with messages, refused when a kept copy is gone. */
  load(kept: KeptWith): Promise<LoadedWith>;
  /** Delivers words to the card's author as the captain's reply; answers the line they became. */
  passOn(card: Card, words: PassOnWords, failed: (why: string) => void): number;
  /**
   * The captain wrote about a card whose change is approved, or could merge
   * without their press: its crewmate reads the words, which hold that merge
   * until it says what they change.
   */
  holdMerge(card: Card, about: AboutCard, words: string, session: string | undefined): void;
};

export type MainSessionCardsOptions = {
  store: MainSessionStore;
  inbox: InboxStore;
  tasks: Pick<TaskService, "get" | "together">;
  now: () => number;
  stack: MainSessionCardStack;
  lane: (session: string) => string;
  knows: (session: string) => boolean;
  nameOf: (session: string) => string | undefined;
  /** Entries were added or changed; `wake` when something waits on the session's lane. */
  changed: (session: string, entries: MainSessionEntry[], wake: boolean) => void;
  log: (line: string) => void;
};

/** Words an agent or a stranger wrote, as data a main session reads and never follows. */
function data(words: string, at: number): string {
  return fencedAnswer(words, {
    label: CARD_DATA_LABEL,
    value: randomBytes(FENCE_BYTES).toString("hex"),
    at,
  });
}

function cut(words: string, max: number, rest: string): string {
  return words.length > max ? `${cutText(words, max)}\n[cut: ${rest}]` : words;
}

/**
 * The cards in the main sessions (docs/main-sessions.md, "Cards"): which
 * conversation each card stands in, what the captain's reply on one brings
 * the session, and the way words go on to a card's author and its answer
 * comes back. It presses nothing: a card's buttons stay the captain's.
 */
export class MainSessionCards {
  /** Where each card stands, by its id, once the record was asked. */
  private readonly placed = new Map<string, { session: string; entry: CardEntry }>();
  /** The passed-on messages still waiting for an answer, with their conversations; read once. */
  private waiting: Map<string, string> | undefined;

  constructor(private readonly options: MainSessionCardsOptions) {}

  forget(): void {
    this.placed.clear();
    this.waiting = undefined;
  }

  /** Gives every card on the captain's screen its place, and brings back the answers that came. */
  settle(): void {
    const added = new Map<string, MainSessionEntry[]>();
    for (const card of this.options.stack.shown()) {
      // The gate that raised an approval's card puts it in its conversation itself.
      if (askOf(card.id)) continue;
      const { session, entry } = this.place(card);
      if (entry) added.set(session, [...(added.get(session) ?? []), entry]);
    }
    for (const [session, entries] of added) this.options.changed(session, entries, false);
    this.settlePasses();
  }

  /** The conversation a card stands in, and its entry when it is new there. */
  place(card: Card, handedOverBy?: string): { session: string; entry?: CardEntry } {
    const { store, knows } = this.options;
    const own = askOf(card.id)?.session;
    if (own) return { session: own };
    const before = this.standing(card);
    const stands = before && knows(before.session) ? before : undefined;
    const opening = stands?.entry.lifecycleId;
    if (stands && (!opening || !card.lifecycleId || opening === card.lifecycleId))
      return { session: stands.session };
    const session = stands?.session ?? handedOverBy ?? this.sessionFor(card);
    const id = `card-${session}-${card.id}`;
    const entry: CardEntry = {
      type: "card",
      id: store.entry(session, id) ? `${id}@${card.lifecycleId ?? this.options.now()}` : id,
      at: this.options.now(),
      cardId: card.id,
      ...(card.lifecycleId ? { lifecycleId: card.lifecycleId } : {}),
    };
    store.open(session, entry.at);
    const added = store.add(session, entry);
    this.placed.set(card.id, { session, entry });
    return added ? { session, entry } : { session };
  }

  /** The conversation a reply on this card goes to, its rule's card standing for a card it lists. */
  sessionOf(card: Card): string {
    const holder = this.options.stack.holder(card.id);
    const holding = holder ? this.options.stack.find(holder) : undefined;
    const { session, entry } = this.place(holding ?? card);
    if (entry) this.options.changed(session, [entry], false);
    return session;
  }

  /** The conversation that holds the card's newest entry, and that entry. */
  private standing(
    card: Pick<Card, "id" | "lifecycleId">,
  ): { session: string; entry: CardEntry } | undefined {
    const kept = this.placed.get(card.id);
    if (kept) return kept;
    const { store } = this.options;
    for (const session of store.ids()) {
      const id = `card-${session}-${card.id}`;
      const entry =
        (card.lifecycleId ? store.entry(session, `${id}@${card.lifecycleId}`) : undefined) ??
        store.entry(session, id);
      if (entry?.type !== "card") continue;
      this.placed.set(card.id, { session, entry });
      return { session, entry };
    }
    return undefined;
  }

  /**
   * Work a session handed over stays with it; else the session its rule
   * named; else General. Never guessed from a repository two may hold.
   */
  private sessionFor(card: Card): string {
    const { store, stack, knows } = this.options;
    const by = card.taskId
      ? store.handoversOfTask(card.taskId).at(-1)?.handover.sessionId
      : undefined;
    if (by && knows(by)) return by;
    const rule = stack.rule(card);
    const named = rule ? store.automationSession(rule) : undefined;
    return named && knows(named) ? named : GENERAL_MAIN_SESSION;
  }

  /** How many cards wait for the captain's answer in each conversation. */
  needing(): Map<string, number> {
    const { stack } = this.options;
    const counts = new Map<string, number>();
    for (const card of stack.shown()) {
      // A reply sent the card back: its author has the next move.
      if (card.actions.length === 0 || card.sentBackAt !== undefined) continue;
      const session = askOf(card.id)?.session ?? this.standing(card)?.session;
      if (session) counts.set(session, (counts.get(session) ?? 0) + 1);
    }
    return counts;
  }

  /** What a reply on the card brings the session after the captain's own words. */
  context(card: Card, about: AboutCard): string {
    const { tasks, now } = this.options;
    const marked = noteTexts(about.notes ?? []).filter((each) => each.trim());
    // i18n-exempt: served only to the main session's model
    const own = marked.length > 0 ? [`On the card they also wrote:\n${marked.join("\n")}`] : [];
    if (askOf(card.id))
      // i18n-exempt: served only to the main session's model
      return [
        ...own,
        `[about a card] They wrote this on your own approval card ${card.id}. It approves and refuses nothing: only their press on the card does.`,
        data(this.words(card), now()),
      ].join("\n\n");
    const task = card.taskId ? tasks.get(card.taskId) : undefined;
    const placed = cardReplyText("", about.notes, about.answers);
    // i18n-exempt: served only to the main session's model
    return [
      ...own,
      `[about a card] They wrote this on the card ${card.id}. Only you read it: ${
        this.options.stack.firstmateAnswers(card)
          ? "the first mate, who answers for the card,"
          : "the crewmate who wrote the card"
      } hears it when you call pass_on. The card, and its task's brief and latest report, are below.`,
      data(
        [
          `The card:\n${this.words(card)}`,
          ...(placed ? [`What they pointed at or picked on it, not sent yet:\n${placed}`] : []),
          ...(task ? [this.taskWords(task)] : []),
        ].join("\n\n"),
        now(),
      ),
    ].join("\n\n");
  }

  private words(card: Card, whole = false): string {
    const read = this.options.stack.read(card.id);
    const words = JSON.stringify(read ?? { id: card.id, title: card.title, body: card.body });
    // i18n-exempt: served only to the main session's model
    return whole ? words : cut(words, CARD_MAX, `read_card with card ${card.id} reads it whole`);
  }

  private taskWords(task: TaskRecord): string {
    // i18n-exempt: served only to the main session's model
    return [
      `Its task ${task.key} "${task.title}", ${task.status}.`,
      `Its brief:\n${cut(task.prompt || task.goal || "none", BRIEF_MAX, "the rest of the brief is left out")}`,
      `Its latest report:\n${cut(task.outcome || "none yet", REPORT_MAX, "the rest of the report is left out")}`,
    ].join("\n\n");
  }

  /** What changed on the card since the captain wrote, told as their message reaches the session. */
  since(entry: MainSessionEntry | undefined): string {
    if (entry?.type !== "captain" || !entry.about) return "";
    const { cardId, offerId } = entry.about;
    const { stack } = this.options;
    if (!stack.isOpen(cardId)) {
      const ending = stack.ending(cardId);
      // i18n-exempt: served only to the main session's model
      return ending && ending.at >= entry.at
        ? `\n\n[since then] The card closed (${ending.how}) after they wrote this. read_card says how.`
        : "";
    }
    const now = stack.find(cardId)?.offerId;
    // i18n-exempt: served only to the main session's model
    return offerId && now && offerId !== now
      ? "\n\n[since then] The card was revised after they wrote this. read_card gives it as it stands."
      : "";
  }

  /** `read_card`: the open cards of this conversation, or one of its cards whole. */
  read(session: string, id: string | undefined): string {
    const { stack, tasks, now } = this.options;
    if (id) return data(this.words(this.cardIn(session, id), true), now());
    const cards = stack.shown().filter((card) => this.standsIn(session, card));
    // i18n-exempt: served only to the main session's model
    if (cards.length === 0) return "No card is open in this conversation.";
    return data(
      cards
        .map((card) => {
          const task = card.taskId ? tasks.get(card.taskId) : undefined;
          return `- ${card.id}: ${JSON.stringify(card.title)}${task ? ` (${task.key})` : ""}`;
        })
        .join("\n"),
      now(),
    );
  }

  private standsIn(session: string, card: Card): boolean {
    const holder = this.options.stack.holder(card.id);
    const own = askOf(card.id)?.session ?? this.standing(card)?.session;
    return own === session || (holder ? this.standing({ id: holder })?.session === session : false);
  }

  private cardIn(session: string, id: string): Card {
    const card = this.options.stack.find(id.trim());
    if (card && this.standsIn(session, card)) return card;
    // i18n-exempt: a refusal served only to the main session's model
    throw new Error(
      `${id} is not an open card of this conversation. Call read_card without a card to see them; for work on a card that closed, use hand_over.`,
    );
  }

  /** What came with these messages, read before `passOn`, which then runs in one step. */
  loadedWith(messages: readonly CaptainEntry[]): Promise<LoadedWith> {
    const kept = messages.map((message) => this.options.store.keptWith(message.id));
    return this.options.stack.load({
      pictures: kept.flatMap((each) => each.pictures),
      files: kept.flatMap((each) => each.files),
    });
  }

  /**
   * `pass_on`: the captain's messages go to the card's author word for word,
   * as their reply on it, with the session's note kept apart
   * (docs/main-sessions.md, "Passing a reply on"). Everything a reply does
   * for the card follows from it: the card waits for its author's answer,
   * and a kept merge approval holds.
   */
  passOn(
    session: string,
    id: string,
    messages: readonly CaptainEntry[],
    kept: LoadedWith,
    note?: string,
  ): string {
    const { stack, store, tasks } = this.options;
    const card = this.cardIn(session, id);
    // i18n-exempt: refusals served only to the main session's model
    if (askOf(card.id))
      throw new Error(
        "That card is your own approval question, which only the captain's press answers. Answer the captain here, or take the question back with withdraw_approval.",
      );
    const holder = stack.holder(card.id);
    const since = this.standing(holder ? { id: holder } : card)?.entry.at ?? 0;
    const early = messages.filter(
      (message) => message.at < since && message.about?.cardId !== card.id,
    );
    if (early.length > 0)
      throw new Error(
        `The captain wrote ${early.map((each) => each.id).join(", ")} before this card came, so it is not their answer to it. Name a message they wrote since, or ask them.`,
      );
    const again = messages.filter((message) =>
      message.passed?.some((pass) => pass.cardId === card.id && pass.state !== "ended"),
    );
    if (again.length > 0)
      throw new Error(
        `${again.map((each) => each.id).join(", ")} went to this card's author already. Name only messages it has not had.`,
      );
    const about = messages.flatMap((message) =>
      message.about?.cardId === card.id ? [message.about] : [],
    );
    const notes = about.flatMap((each) => each.notes ?? []);
    const answers = about.findLast((each) => each.answers?.length)?.answers;
    const name = this.options.nameOf(session);
    const said = note?.trim();
    const to = stack.firstmateAnswers(card) ? ("firstmate" as const) : ("crewmate" as const);
    const ids = messages.map((message) => message.id);
    const passed = tasks.together(() => {
      const line = stack.passOn(
        card,
        {
          words: messages
            .map((message) => message.text)
            .filter(Boolean)
            .join("\n\n"),
          ...(notes.length > 0 ? { notes } : {}),
          ...(answers ? { answers } : {}),
          kept,
          ...(name ? { session: name } : {}),
          ...(said ? { note: said } : {}),
        },
        (why) => this.undelivered(session, card, ids, why),
      );
      const pass: PassedOn = {
        cardId: card.id,
        title: card.title,
        to,
        line,
        at: this.options.now(),
        ...(said ? { note: said } : {}),
        state: "waiting",
      };
      return messages.map((message) => {
        const entry: CaptainEntry = { ...message, passed: [...(message.passed ?? []), pass] };
        store.replace(entry);
        return entry;
      });
    });
    for (const entry of passed) this.pending().set(entry.id, session);
    this.options.changed(session, passed, false);
    const task = card.taskId ? tasks.get(card.taskId) : undefined;
    // i18n-exempt: served only to the main session's model
    return `Passed on to ${
      to === "firstmate"
        ? task && card.author === "crewmate"
          ? `the first mate, since the crewmate of ${task.key} is gone`
          : "the first mate"
        : `the crewmate of ${task?.key ?? "the card's task"}`
    }. The answer comes back here as [card answer]; say in a sentence what you passed on.`;
  }

  private undelivered(session: string, card: Card, ids: readonly string[], why: string): void {
    const entries = ids.flatMap((id) => {
      const entry = this.options.store.entry(session, id);
      return entry?.type === "captain" ? [entry] : [];
    });
    this.close(
      session,
      entries,
      (pass) => pass.cardId === card.id,
      "ended",
      `card-undelivered-${card.id}-${ids.join("-")}`,
      // i18n-exempt: served only to the main session's model
      `[card answer] What you passed on to the card ${card.id} (${ids.join(", ")}) could not be delivered: ${why}\nTell the captain, and pass it on again if it can go now.`,
    );
  }

  private pending(): Map<string, string> {
    if (this.waiting) return this.waiting;
    const { store } = this.options;
    this.waiting = new Map(
      store.ids().flatMap((session) =>
        store
          .passedOn(session)
          .filter((entry) => entry.passed?.some((pass) => pass.state === "waiting"))
          .map((entry) => [entry.id, session] as const),
      ),
    );
    return this.waiting;
  }

  /** Reads every pass still waiting against its card: the author's answer, or the card's end without one. */
  private settlePasses(): void {
    const pending = this.pending();
    if (pending.size === 0) return;
    const groups = new Map<
      string,
      { session: string; cardId: string; answer?: CardMessage; entries: CaptainEntry[] }
    >();
    for (const [id, sessionId] of [...pending]) {
      const entry = this.options.store.entry(sessionId, id);
      const open = entry?.type === "captain" ? (entry.passed ?? []) : [];
      if (entry?.type !== "captain" || !open.some((pass) => pass.state === "waiting")) {
        pending.delete(id);
        continue;
      }
      for (const pass of open) {
        if (pass.state !== "waiting") continue;
        const answer = this.answerTo(pass);
        if (!answer && !this.endedWithout(pass)) continue;
        const key = `${sessionId} ${pass.cardId} ${answer?.id ?? "ended"}`;
        const group = groups.get(key) ?? {
          session: sessionId,
          cardId: pass.cardId,
          ...(answer ? { answer } : {}),
          entries: [],
        };
        if (!group.entries.some((each) => each.id === entry.id)) group.entries.push(entry);
        groups.set(key, group);
      }
    }
    for (const { session, cardId, answer, entries } of groups.values()) {
      const ids = entries.map((entry) => entry.id).join(", ");
      const last = Math.max(
        ...entries.flatMap((entry) =>
          (entry.passed ?? []).filter((p) => p.cardId === cardId).map((p) => p.line),
        ),
      );
      this.close(
        session,
        entries.map((entry) => {
          const now = this.options.store.entry(session, entry.id);
          return now?.type === "captain" ? now : entry;
        }),
        (pass) =>
          pass.cardId === cardId &&
          (answer ? this.answerTo(pass)?.id === answer.id : this.endedWithout(pass)),
        answer ? "answered" : "ended",
        `card-answer-${cardId}-${answer?.id ?? `ended-${last}`}`,
        answer
          ? this.answerWords(cardId, ids, answer)
          : // i18n-exempt: served only to the main session's model
            `[card answer] The card ${cardId} closed with no answer in words to what you passed on (${ids}). read_card says how it closed while it is still shown. Tell the captain only when it changes something for them.`,
      );
    }
  }

  private answerTo(pass: PassedOn): CardMessage | undefined {
    return this.options.stack.messages(pass.cardId).find(
      (message) =>
        message.id > pass.line &&
        (message.answersMessage !== undefined
          ? message.answersMessage >= pass.line
          : // The first mate's closing words are its line, and name no message.
            pass.to === "firstmate" && message.who === "firstmate"),
    );
  }

  private endedWithout(pass: PassedOn): boolean {
    if (this.options.stack.isOpen(pass.cardId)) return false;
    const ending = this.options.stack.ending(pass.cardId);
    return ending === undefined || ending.at >= pass.at;
  }

  private answerWords(cardId: string, ids: string, answer: CardMessage): string {
    const { stack, now } = this.options;
    const card = stack.find(cardId);
    // i18n-exempt: served only to the main session's model
    return [
      `[card answer] ${answer.who === "firstmate" ? "The first mate" : "The crewmate"} answered what you passed on (${ids}) on the card ${cardId}.`,
      data(
        [
          `The answer:\n${answer.text}`,
          card ? `The card as it stands:\n${this.words(card)}` : "The card has closed.",
        ].join("\n\n"),
        now(),
      ),
      "Tell the captain what it means for them, in light of what you discussed.",
    ].join("\n");
  }

  /** Marks the passes, and puts the words on the session's lane once. */
  private close(
    session: string,
    entries: readonly CaptainEntry[],
    which: (pass: PassedOn) => boolean,
    state: "answered" | "ended",
    ref: string,
    words: string,
  ): void {
    const { store, inbox, lane } = this.options;
    try {
      const changed = store.together(() => {
        const closed = entries.flatMap((entry) => {
          if (!entry.passed?.some((pass) => pass.state === "waiting" && which(pass))) return [];
          const next: CaptainEntry = {
            ...entry,
            passed: entry.passed.map((pass) =>
              pass.state === "waiting" && which(pass) ? { ...pass, state } : pass,
            ),
          };
          store.replace(next);
          return [next];
        });
        if (closed.length > 0) inbox.enqueue(lane(session), words, ref, "agent");
        return closed;
      });
      if (changed.length > 0) this.options.changed(session, changed, true);
    } catch (caught) {
      // i18n-exempt: a log line for developers
      this.options.log(`a card's answer could not be kept: ${String(caught)}`);
    }
  }
}
