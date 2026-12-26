import { randomUUID } from "node:crypto";
import type { AttachmentRef } from "@shared/attachments";
import type { CutOff } from "@shared/authFailure";
import { cardAnswerLines } from "@shared/cardAnswerLines";
import { noteTexts } from "@shared/cardNotes";
import type { Card } from "@shared/cards";
import type { FmUsage } from "@shared/events";
import * as m from "@shared/i18n/messages.generated";
import {
  type AboutCard,
  GENERAL_MAIN_SESSION,
  type Handover,
  MAIN_SESSION_NAME_MAX,
  MAIN_SESSION_PAGE_MAX,
  type MainSessionAutomation,
  type MainSessionCardReplyResult,
  type MainSessionChange,
  type MainSessionCreate,
  type MainSessionEdit,
  type MainSessionEditResult,
  type MainSessionEntry,
  type MainSessionPage,
  type MainSessionReadRequest,
  type MainSessionSendResult,
  type MainSessionSummary,
  type MainSessionUsage,
} from "@shared/mainSession";
import { cutText } from "@shared/textCut";
import type { JobExit } from "../jobs/jobManager";
import type { HandoverFacts } from "../orchestrator/handoverNote";
import type { MainSessionRepository } from "../prompts/mainSession";
import type { Told } from "../session/conversationRules";
import type { SessionImage } from "../session/session";
import type { BoundTool } from "../session/tools";
import type { InboxRow, InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import type { TaskChange } from "../tasks/taskWriter";
import type { MainSessionApprovals } from "./approvals";
import { type MainSessionCardStack, MainSessionCards } from "./cards";
import { MainConversation, type OpenedMainSession } from "./conversation";
import { type HandOverInput, mainSessionTools } from "./mainSessionTools";
import { scratchCopy } from "./scratch";
import type { CaptainEntry, KeptHandover, KeptSession, KeptWith, MainSessionStore } from "./store";

/** Each main session's inbox lane and the owner of its programs: this, then its id. */
export const MAIN_SESSION_LANE = "main-session-";
/** A quiet session lets its model session go after this long; the next message resumes it. */
const IDLE_MS = 15 * 60_000;
/** The most of one report a result hands the model; `handed_over` reads the rest. */
const REPORT_MAX = 12_000;
const RECAP_ENTRIES = 30;
const RECAP_ENTRY_MAX = 1_500;
const LISTED_HANDOVERS = 20;

/** What a session holds as its model is opened on it: only repositories the app still has. */
export type MainSessionHolding = {
  /** Absent for General. */
  name?: string;
  repositories: MainSessionRepository[];
};

/** The captain's message, its attachments already kept. */
export type MainSessionMessage = {
  id: string;
  /** What the captain typed. */
  text: string;
  /** The same as the model reads it: pasted text and attached files after the words. */
  served: string;
  attached: string[];
  kept: KeptWith;
  /** The card it is a reply on. */
  about?: { card: Card; facts: AboutCard };
};

export type MainSessionsOptions = {
  store: MainSessionStore;
  inbox: InboxStore;
  tasks: Pick<TaskService, "get" | "byKey" | "graph" | "capture" | "reportEntries" | "together">;
  now: () => number;
  /** Every repository the captain added, whichever project it is in. */
  repositories: () => MainSessionRepository[];
  /** A session's tokens by day, and its crew's, from the usage ledger. */
  tokens: (chat: string, crew: readonly string[]) => MainSessionUsage;
  /** Ends what a session left running, whose reach shrank. */
  endPrograms: (owner: string) => void;
  scratchDir: (id: string) => string;
  /** Where a copy is made before it moves in, which the session cannot write. */
  stagingDir: (id: string) => string;
  /** Removes every transcript and scratch copy, for the purge. */
  removeFiles: () => Promise<void>;
  /** The first mate's door for a handover (`FirstmateAgent.handOver`, `pokeInbox`). */
  firstmate: {
    handOver(words: string, handover: HandoverFacts, attachments: AttachmentRef[]): string;
    pokeInbox(): void;
  };
  /** The captain's cards, and the way to the author of each. */
  cards: MainSessionCardStack;
  /** The captain's answers to the calls their approval mode stops. */
  approvals: Pick<MainSessionApprovals, "resume" | "withdraw" | "withdrawGone">;
  open(
    id: string,
    holding: MainSessionHolding,
    tools: BoundTool[],
  ): Promise<Omit<OpenedMainSession, "key" | "recap"> & { resumed: boolean }>;
  key: () => string | undefined;
  /** Why the seat's account cannot serve now, in a sentence; undefined when it can. */
  pause: () => string | undefined;
  loadImages: (refs: readonly AttachmentRef[]) => SessionImage[];
  usage: (id: string, opened: OpenedMainSession, usage: FmUsage) => void;
  cutOff: (accountId: string, cutOff: CutOff) => void;
  push: (change: MainSessionChange) => void;
  log: (line: string) => void;
};

/**
 * The captain's words in one message: what they typed, else what they wrote
 * and picked on the card it is about, else the names of what they attached.
 */
function wordsOf(entry: CaptainEntry): string {
  return (
    entry.text ||
    [...noteTexts(entry.about?.notes ?? []), ...cardAnswerLines(entry.about?.answers ?? [])].join(
      "\n",
    ) ||
    `[${(entry.attached ?? []).join(", ")}]`
  );
}

/** A repository by its name or id, as a model writes it. */
function named(
  repositories: readonly MainSessionRepository[],
  name: string,
): MainSessionRepository | undefined {
  const wanted = name.trim().toLowerCase();
  return repositories.find((repo) => repo.id === name.trim() || repo.name.toLowerCase() === wanted);
}

/** What a task's end means to the conversation that asked for it. */
function outcomeOf(task: TaskRecord): "done" | "dropped" | "failed" {
  if (task.closedReason === "failed") return "failed";
  return task.status === "dropped" ? "dropped" : "done";
}

/**
 * The captain's main sessions (docs/main-sessions.md): the conversations
 * they make over the repositories they choose, and a general one; what each
 * hands to the first mate, and the way each result comes back. It owns no task: a handover becomes tasks
 * only by the first mate's tools, and results are read from the task
 * record, so a restart finds whatever a stop kept it from hearing.
 */
export class MainSessions {
  private readonly conversations = new Map<string, MainConversation>();
  /** The last summary each view was told, to tell only what changed. */
  private readonly told = new Map<string, string>();
  private reading = false;
  private disposed = false;
  /** The open handovers' messages and tasks, by id: what a task change is read for. */
  private watched = new Set<string>();
  /** The cards that stand in the conversations (docs/main-sessions.md, "Cards"). */
  readonly cards: MainSessionCards;

  constructor(private readonly options: MainSessionsOptions) {
    this.cards = new MainSessionCards({
      store: options.store,
      inbox: options.inbox,
      tasks: options.tasks,
      now: options.now,
      stack: options.cards,
      lane: (id) => this.lane(id),
      knows: (id) => this.knows(id),
      nameOf: (id) => this.nameOf(id),
      changed: (id, entries, wake) => {
        this.tell(id, entries);
        if (wake && !this.disposed) this.conversation(id).poke();
      },
      log: options.log,
    });
  }

  static laneOf(id: string): string {
    return `${MAIN_SESSION_LANE}${id}`;
  }

  /** Boot: replies cut mid-word are closed, results missed are found, and waiting messages run. */
  start(): void {
    this.options.store.closeStreaming();
    this.options.approvals.resume();
    this.settle();
    this.settleCards();
    for (const id of this.options.store.ids()) this.conversation(id).poke();
  }

  /** The ticker's beat: retries due, quiet sessions let go, and a changed standing told. */
  tick(): void {
    if (this.disposed) return;
    for (const conversation of this.conversations.values()) {
      conversation.poke();
      conversation.rest(IDLE_MS);
    }
    // An answer or a card's end that no change of the stack told of.
    this.settleCards();
    this.options.approvals.withdrawGone((id) => !this.knows(id));
    this.tellMoved();
  }

  /** Tells the views each session whose standing changed since they were last told of it. */
  private tellMoved(): void {
    if (this.told.size === 0) return;
    for (const summary of this.summaries()) {
      const now = JSON.stringify(summary);
      const before = this.told.get(summary.id);
      if (before === undefined || before === now) continue;
      this.told.set(summary.id, now);
      this.options.push({ summary, entries: [] });
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.all([...this.conversations.values()].map((each) => each.dispose()));
  }

  /**
   * Settings' purge: every conversation with its waiting messages, its
   * transcripts and its scratch copies; the sessions stay, empty. Each session's last write lands
   * before the folders go; the client's own copies stay, as the first mate's do.
   */
  async purge(): Promise<void> {
    const { inbox, store } = this.options;
    const ids = store.ids();
    await Promise.all([...this.conversations.values()].map((each) => each.dispose()));
    this.conversations.clear();
    this.watched.clear();
    this.options.approvals.withdrawGone(() => true);
    store.together(() => {
      for (const id of ids) inbox.deleteFor(MainSessions.laneOf(id));
      store.purge();
    });
    this.told.clear();
    this.cards.forget();
    await this.options.removeFiles();
    for (const summary of this.list()) this.tell(summary.id, []);
  }

  /** General first, then the captain's own, newest first, archived ones among them. */
  list(): MainSessionSummary[] {
    const summaries = this.summaries();
    for (const summary of summaries) this.told.set(summary.id, JSON.stringify(summary));
    return summaries;
  }

  private summaries(): MainSessionSummary[] {
    const { store, repositories } = this.options;
    const sessions = store.sessions();
    const facts = { waiting: this.cards.needing(), repositories: repositories() };
    const general = sessions.find((session) => session.id === GENERAL_MAIN_SESSION);
    return [general, ...sessions.filter((session) => session !== general)].map((session) =>
      this.summary(session?.id ?? GENERAL_MAIN_SESSION, session, facts),
    );
  }

  /** Makes a session over the repositories the captain chose. */
  create(input: MainSessionCreate): MainSessionEditResult {
    const unknown = this.unknownRepository(input.repositoryIds, []);
    if (unknown) return { ok: false, text: m.mainSessionRepositoryGone() };
    const session: KeptSession = {
      id: randomUUID().slice(0, 12),
      name: input.name,
      createdAt: this.options.now(),
      repositoryIds: [...new Set(input.repositoryIds)],
    };
    this.options.store.save(session);
    this.tell(session.id, []);
    return { ok: true, session: this.summary(session.id) };
  }

  /**
   * Renames a session, changes its repositories, archives it or brings it
   * back. The conversation, its handovers and its cards stay as they are;
   * an archived one hears its results and runs no turn until it is back.
   */
  async edit(edit: MainSessionEdit): Promise<MainSessionEditResult> {
    const { store, now } = this.options;
    if (edit.id === GENERAL_MAIN_SESSION) return { ok: false, text: m.mainSessionGeneralStays() };
    const before = store.session(edit.id);
    if (!before) return { ok: false, text: m.mainSessionGone() };
    const repositoryIds = edit.repositoryIds
      ? [...new Set(edit.repositoryIds)]
      : before.repositoryIds;
    if (this.unknownRepository(repositoryIds, before.repositoryIds))
      return { ok: false, text: m.mainSessionRepositoryGone() };
    const { archivedAt, ...open } = before;
    const archived = edit.archived ?? archivedAt !== undefined;
    store.save({
      ...open,
      name: edit.name ?? before.name ?? "",
      repositoryIds,
      ...(archived ? { archivedAt: archivedAt ?? now() } : {}),
    });
    if (before.repositoryIds.some((repo) => !repositoryIds.includes(repo))) {
      // What it can no longer read, nothing it left running may go on reading.
      this.options.endPrograms(this.lane(edit.id));
      await this.conversations.get(edit.id)?.narrow();
    }
    this.tell(edit.id, []);
    if (!archived && archivedAt !== undefined) this.conversation(edit.id).poke();
    return { ok: true, session: this.summary(edit.id) };
  }

  /** A repository neither added to the app nor held by the session already. */
  private unknownRepository(ids: readonly string[], held: readonly string[]): string | undefined {
    const known = new Set([...this.options.repositories().map((repo) => repo.id), ...held]);
    return ids.find((id) => !known.has(id));
  }

  /** The tasks its handovers made: what its board shows. */
  tasksIn(id: string): string[] {
    return this.options.store.tasksOf(id);
  }

  usage(id: string): MainSessionUsage {
    return this.options.tokens(MainSessions.laneOf(id), this.options.store.countedTasksOf(id));
  }

  automations(): MainSessionAutomation[] {
    return this.options.store.automations().filter((each) => this.knows(each.sessionId));
  }

  /** Names the session a rule's new cards go to; a card that stands somewhere stays there. */
  setAutomationSession({ ruleId, sessionId }: MainSessionAutomation): void {
    const named = sessionId === GENERAL_MAIN_SESSION ? null : sessionId;
    if (named !== null && !this.knows(named)) throw new Error(m.mainSessionGone());
    this.options.store.setAutomationSession(ruleId, named);
  }

  read(request: MainSessionReadRequest): MainSessionPage {
    const limit = Math.min(request.limit, MAIN_SESSION_PAGE_MAX);
    const page = this.options.store.page(request.id, limit, request.before);
    // The record keeps a reply paragraph by paragraph; a view reads it to the last word.
    const draft = this.conversations.get(request.id)?.draft();
    if (!draft) return page;
    return {
      ...page,
      entries: page.entries.map((entry) => (entry.id === draft.id ? draft : entry)),
    };
  }

  /** Whether a message can be sent there, before its attachments are kept. */
  knows(id: string): boolean {
    return id === GENERAL_MAIN_SESSION || this.options.store.has(id);
  }

  send(message: MainSessionMessage): MainSessionSendResult {
    const { store, inbox } = this.options;
    if (!this.knows(message.id)) return { ok: false, text: m.mainSessionGone() };
    if (this.archived(message.id)) return { ok: false, text: m.mainSessionArchivedNoMessage() };
    const text = message.text.trim();
    const about = message.about;
    const marked = Boolean(about?.facts.notes?.length || about?.facts.answers?.length);
    if (!text && message.attached.length === 0 && !marked)
      return { ok: false, text: m.mainSessionEmpty() };
    const lane = this.lane(message.id);
    const entry: MainSessionEntry = {
      type: "captain",
      id: randomUUID().slice(0, 12),
      at: this.options.now(),
      text,
      ...(message.attached.length > 0 ? { attached: message.attached } : {}),
      ...(about ? { about: about.facts } : {}),
    };
    const context = about ? `\n\n${this.cards.context(about.card, about.facts)}` : "";
    store.together(() => {
      store.open(message.id, entry.at);
      store.add(message.id, entry, message.kept);
      // i18n-exempt: served only to the main session's model
      inbox.enqueue(
        lane,
        // i18n-exempt: served only to the main session's model
        `[captain message ${entry.id}]\n${message.served}${context}`,
        entry.id,
        "captain",
      );
      // The captain writing again is a try again: what waited out a failure goes with it, in order.
      inbox.endOutage(lane);
    });
    // Writing in a conversation is reading it.
    store.markRead(message.id);
    this.tell(message.id, [entry]);
    this.conversation(message.id).poke();
    return { ok: true };
  }

  /** The card a reply may be written on: an open one, or an ended one still shown. */
  cardToReplyOn(cardId: string): Card | undefined {
    const card = this.options.cards.find(cardId);
    return card?.replies === false ? undefined : card;
  }

  /** The captain's reply on a card, kept in the conversation the card stands in. */
  replyOn(
    card: Card,
    reply: Omit<MainSessionMessage, "id" | "about"> & Pick<AboutCard, "notes" | "answers">,
  ): MainSessionCardReplyResult {
    const { notes, answers, ...message } = reply;
    const session = this.cards.sessionOf(card);
    const facts: AboutCard = {
      cardId: card.id,
      title: card.title,
      ...(card.offerId ? { offerId: card.offerId } : {}),
      ...(notes ? { notes } : {}),
      ...(answers ? { answers } : {}),
    };
    const sent = this.send({ id: session, ...message, about: { card, facts } });
    if (!sent.ok) return sent;
    this.options.cards.holdMerge(card, facts, message.text, this.nameOf(session));
    return { ok: true, session };
  }

  markRead(id: string): void {
    if (this.options.store.unread(id) === 0) return;
    this.options.store.markRead(id);
    this.tell(id, []);
  }

  async stop(id: string): Promise<void> {
    await this.conversations.get(id)?.stop();
  }

  /** A background program ended: a session's own next turn hears it; undefined for any other owner's. */
  jobEnded(end: JobExit): Told | undefined {
    if (!end.ownerId.startsWith(MAIN_SESSION_LANE)) return undefined;
    const id = end.ownerId.slice(MAIN_SESSION_LANE.length);
    const how = end.interrupted
      ? // i18n-exempt: served only to the main session's model
        "was stopped with the app"
      : // i18n-exempt: served only to the main session's model
        `ended with exit code ${end.exitCode ?? "unknown"}`;
    this.options.inbox.enqueue(
      this.lane(id),
      // i18n-exempt: served only to the main session's model
      `[background program] "${cutText(end.command, 200)}" ${how}.${end.tail ? `\n${end.tail}` : ""}`,
      `job-${end.jobId}`,
      "agent",
    );
    if (!this.disposed) this.conversation(id).poke();
    return "kept";
  }

  /** A committed task change: only one that touches work handed over is read. */
  heard(change: Pick<TaskChange, "taskIds" | "events">): void {
    if (this.watched.size === 0) return;
    if (
      change.taskIds.some((taskId) => this.watched.has(taskId)) ||
      change.events.some((event) => event.ref !== null && this.watched.has(event.ref))
    )
      this.moved();
  }

  /** An approval's card went up or was answered: the views see it, and the session reads the answer. */
  approvalMoved(id: string, entries: MainSessionEntry[]): void {
    this.tell(id, entries);
    if (entries.length === 0 && !this.disposed) this.conversation(id).poke();
  }

  /** Something handed over moved, or a card did: read both again, once. */
  moved(): void {
    if (this.reading || this.disposed) return;
    this.reading = true;
    // Never inside the change that told of it: a listener writes nothing of its own there.
    queueMicrotask(() => {
      this.reading = false;
      if (this.disposed) return;
      this.settle();
      this.settleCards();
      this.tellMoved();
    });
  }

  private settleCards(): void {
    try {
      this.cards.settle();
    } catch (caught) {
      // i18n-exempt: a log line for developers
      this.options.log(`the cards could not be read: ${String(caught)}`);
    }
  }

  private nameOf(id: string): string | undefined {
    return this.options.store.session(id)?.name;
  }

  private archived(id: string): boolean {
    return this.options.store.session(id)?.archivedAt !== undefined;
  }

  private holding(
    id: string,
    session = this.options.store.session(id),
    added = this.options.repositories(),
  ): MainSessionHolding {
    const byId = new Map(added.map((repo) => [repo.id, repo]));
    return {
      ...(session?.name !== undefined ? { name: session.name } : {}),
      repositories: (session?.repositoryIds ?? []).flatMap((repo) => byId.get(repo) ?? []),
    };
  }

  private lane(id: string): string {
    const lane = MainSessions.laneOf(id);
    this.options.inbox.reserveServiceRecipient(lane);
    return lane;
  }

  private conversation(id: string): MainConversation {
    const known = this.conversations.get(id);
    if (known) return known;
    const { store, inbox, now } = this.options;
    const made = new MainConversation(id, this.lane(id), {
      store,
      inbox,
      now,
      open: (session) => this.open(session),
      key: (session) => this.key(session),
      paused: (session) => this.archived(session) || this.options.pause() !== undefined,
      pictures: (row) => this.pictures(row),
      since: (row) => this.cards.since(this.entryOf(id, row)),
      fromCaptain: (row) => this.entryOf(id, row)?.type === "captain",
      changed: (session, entries) => this.tell(session, entries),
      usage: this.options.usage,
      cutOff: this.options.cutOff,
      log: this.options.log,
    });
    this.conversations.set(id, made);
    return made;
  }

  private entryOf(id: string, row: InboxRow): MainSessionEntry | undefined {
    return row.ref ? this.options.store.entry(id, row.ref) : undefined;
  }

  private pictures(row: InboxRow): SessionImage[] {
    const kept = row.ref ? this.options.store.keptWith(row.ref).pictures : [];
    if (kept.length === 0) return [];
    try {
      return this.options.loadImages(kept);
    } catch (caught) {
      // i18n-exempt: a log line for developers
      this.options.log(`a main session's picture could not be read: ${String(caught)}`);
      return [];
    }
  }

  private summary(
    id: string,
    session = this.options.store.session(id),
    facts?: { waiting: Map<string, number>; repositories: MainSessionRepository[] },
  ): MainSessionSummary {
    const holding = this.holding(id, session, facts?.repositories);
    const waiting = (facts?.waiting ?? this.cards.needing()).get(id) ?? 0;
    const running = this.running(id);
    const conversation = this.conversations.get(id);
    const why = this.options.key()
      ? (this.options.pause() ?? conversation?.trouble)
      : m.mainSessionNoModel();
    const state = conversation?.working() ? "working" : why ? "paused" : "idle";
    return {
      id,
      ...(holding.name !== undefined && session
        ? {
            name: holding.name,
            repositories: holding.repositories.map(({ id: repo, name }) => ({ id: repo, name })),
            createdAt: session.createdAt,
          }
        : {}),
      ...(session?.archivedAt !== undefined ? { archivedAt: session.archivedAt } : {}),
      state,
      unread: this.options.store.unread(id),
      ...(waiting > 0 ? { waiting } : {}),
      ...(running > 0 ? { running } : {}),
      takesCards: true,
      ...(state === "paused" && why ? { why } : {}),
    };
  }

  /** Its tasks not closed yet; one it handed over with others still open counts until all are told. */
  private running(id: string): number {
    const { store, tasks } = this.options;
    const ids = new Set(
      store.openHandovers().flatMap((kept) => (kept.handover.sessionId === id ? kept.taskIds : [])),
    );
    return [...ids].filter((taskId) => {
      const status = tasks.get(taskId)?.status;
      return status !== undefined && status !== "done" && status !== "dropped";
    }).length;
  }

  private tell(id: string, entries: MainSessionEntry[]): void {
    const summary = this.summary(id);
    this.told.set(id, JSON.stringify(summary));
    this.options.push({ summary, entries });
  }

  /** What a session is opened on: another model, account or set of repositories opens it anew. */
  private key(id: string): string | undefined {
    const seat = this.options.key();
    return seat && `${seat} ${JSON.stringify(this.holding(id))}`;
  }

  private async open(id: string): Promise<OpenedMainSession> {
    const key = this.key(id);
    if (!key) throw new Error(m.mainSessionNoModel());
    const { resumed, ...opened } = await this.options.open(id, this.holding(id), this.tools(id));
    const recap = resumed ? undefined : this.recap(id);
    return { ...opened, key, ...(recap ? { recap } : {}) };
  }

  /** The conversation so far, for a model that remembers none of it: a new sign-in, model kind or prompt. */
  private recap(id: string): string | undefined {
    const waiting = new Set(this.options.inbox.allFor(this.lane(id)).map((row) => row.ref));
    const lines = this.options.store
      .page(id, RECAP_ENTRIES)
      .entries.filter((entry) => !waiting.has(entry.id))
      .flatMap((entry) => {
        if (entry.type === "captain")
          // i18n-exempt: served only to the main session's model
          return `[captain message ${entry.id}]${entry.about ? ` (on the card ${entry.about.cardId})` : ""}\n${cutText(wordsOf(entry), RECAP_ENTRY_MAX)}`;
        if (entry.type === "reply") return `[you]\n${cutText(entry.text, RECAP_ENTRY_MAX)}`;
        // i18n-exempt: served only to the main session's model
        if (entry.type === "handover") return `[you handed over] ${entry.handover.title}`;
        if (entry.type === "result")
          return `[result] ${this.options.tasks.get(entry.taskId)?.title ?? entry.taskId}: ${entry.outcome}`;
        return [];
      });
    if (lines.length === 0) return undefined;
    // i18n-exempt: served only to the main session's model
    return `[earlier in this conversation, which you do not remember; answer none of it again]\n\n${lines.join("\n\n")}\n\n[now]`;
  }

  private tools(id: string): BoundTool[] {
    return mainSessionTools({
      handOver: (input) => this.handOver(id, input),
      scratchCopy: (name) => this.copy(id, name),
      handedOver: (task) => this.handedOver(id, task),
      offerSession: (input) => this.offerSession(id, input),
      withdrawApproval: (call) => this.options.approvals.withdraw(id, call),
      readCard: (card) => this.cards.read(id, card),
      passOn: async (input) => {
        const kept = await this.cards.loadedWith(this.captainEntries(id, input.messages));
        // Read again: the same messages may have gone to the card meanwhile.
        const messages = this.captainEntries(id, input.messages);
        return this.cards.passOn(id, input.card, messages, kept, input.note);
      },
    });
  }

  private repository(id: string, name: string): MainSessionRepository {
    const { repositories } = this.holding(id);
    const found = named(repositories, name);
    if (found) return found;
    // i18n-exempt: a refusal served only to the main session's model
    throw new Error(
      repositories.length > 0
        ? `"${name}" is not a repository of this session. Name one of: ${repositories.map((repo) => `${repo.name} (${repo.id})`).join(", ")}. The captain adds another with Add repo at the top of the session.`
        : "This session has no repository. Leave repositories out, or call offer_session with the ones this needs, so the captain can start a session that holds them.",
    );
  }

  /** `offer_session`: a session the captain can start from the reply, filled in; it makes none. */
  private offerSession(id: string, input: { name: string; repositories: string[] }): string {
    const added = this.options.repositories();
    const found = input.repositories.map((name) => ({ name, repo: named(added, name) }));
    const wrong = found.filter(({ repo }) => repo === undefined);
    const name = cutText(input.name.trim(), MAIN_SESSION_NAME_MAX);
    // i18n-exempt: refusals served only to the main session's model
    if (wrong.length > 0 || found.length === 0)
      throw new Error(
        `${wrong.length > 0 ? `The captain has not added ${wrong.map((each) => each.name).join(", ")}. ` : ""}Name one or more of: ${added.map((repo) => `${repo.name} (${repo.id})`).join(", ") || "none yet, so ask them to add one with New session"}.`,
      );
    if (!name) throw new Error("A session needs a name.");
    this.conversation(id).offer({
      name,
      repositoryIds: [...new Set(found.flatMap(({ repo }) => repo?.id ?? []))],
    });
    // i18n-exempt: served only to the main session's model
    return "Under your reply the captain now sees a button that opens New session with this filled in. Say in a sentence why that session would help. Nothing is made until they press it.";
  }

  private async copy(id: string, name: string): Promise<string> {
    const repo = this.repository(id, name);
    if (repo.path === null)
      // i18n-exempt: a refusal served only to the main session's model
      throw new Error(
        `${repo.name} stands only on another computer, so it cannot be copied here. Hand over a question about it, or work from what you know.`,
      );
    const { dir, made } = await scratchCopy(
      { ...repo, path: repo.path },
      this.options.scratchDir(id),
      this.options.stagingDir(id),
    );
    // i18n-exempt: served only to the main session's model
    return made
      ? `Your copy of ${repo.name}, at its last commit, is ${dir}. It has no remote and never merges.`
      : `Your copy of ${repo.name} is already at ${dir}, with whatever you did there. To start over, delete that folder and ask again.`;
  }

  /**
   * One handover, checked and delivered (docs/main-sessions.md, "Handing
   * over"): the captain's words are read from this conversation's own
   * record by their ids, so the model can choose which of them ask for the
   * work and can never write them.
   */
  private handOver(id: string, input: HandOverInput): string {
    const { store, firstmate } = this.options;
    const words = this.captainWords(id, input.messages);
    const repositories = this.touched(id, input);
    const validation = input.validated_by
      ? this.validation(id, input.validated_by, input)
      : undefined;
    const session = this.nameOf(id);
    const handover: Handover = {
      id: randomUUID().slice(0, 12),
      sessionId: id,
      kind: input.kind,
      title: input.title.trim(),
      goal: input.goal.trim(),
      captainWords: words.text,
      decisions: (input.decisions ?? []).map((each) => each.trim()).filter(Boolean),
      repoIds: repositories.map((repo) => repo.id),
      ...(validation ? { validatedBy: validation.id } : {}),
    };
    if (!handover.title || !handover.goal)
      // i18n-exempt: a refusal served only to the main session's model
      throw new Error("A handover needs a title and a goal.");
    // The message and this session's own record of it stand or fall together.
    const entry = this.options.tasks.together(() =>
      store.addHandover(
        handover,
        firstmate.handOver(
          words.text,
          {
            id: handover.id,
            kind: handover.kind,
            title: handover.title,
            goal: handover.goal,
            decisions: handover.decisions,
            ...(session !== undefined ? { session } : {}),
            repositories: repositories.map(({ id: repoId, name }) => ({ id: repoId, name })),
            ...(validation ? { validatedBy: validation.key } : {}),
            ...(words.kept.files.length > 0
              ? { files: words.kept.files.map(({ name, path }) => ({ name, path })) }
              : {}),
          },
          words.kept.pictures,
        ),
        this.options.now(),
      ),
    );
    this.watch();
    this.tell(id, [entry]);
    firstmate.pokeInbox();
    // i18n-exempt: served only to the main session's model
    return `Handed over as ${handover.id}. The first mate makes the tasks; each result comes back here by itself.`;
  }

  private captainWords(id: string, messages: readonly string[]): { text: string; kept: KeptWith } {
    const entries = this.captainEntries(id, messages);
    const kept = entries.map((entry) => this.options.store.keptWith(entry.id));
    return {
      text: entries.map(wordsOf).join("\n\n"),
      kept: {
        pictures: kept.flatMap((each) => each.pictures),
        files: kept.flatMap((each) => each.files),
      },
    };
  }

  /** The captain's messages here that the model named, oldest first. */
  private captainEntries(id: string, messages: readonly string[]): CaptainEntry[] {
    const { store } = this.options;
    const named = [...new Set(messages.map((each) => each.trim()).filter(Boolean))];
    const found = named.map((message) => ({ message, entry: store.entry(id, message) }));
    const wrong = found.filter(({ entry }) => entry?.type !== "captain");
    if (named.length === 0 || wrong.length > 0) {
      const recent = store
        .page(id, MAIN_SESSION_PAGE_MAX)
        .entries.flatMap((entry) =>
          entry.type === "captain" ? [`${entry.id}: ${cutText(wordsOf(entry), 80)}`] : [],
        )
        .slice(-10);
      // i18n-exempt: a refusal served only to the main session's model
      throw new Error(
        `${wrong.length > 0 ? `No message of the captain's here has the id ${wrong.map(({ message }) => message).join(", ")}. ` : ""}Name in messages the captain's messages that ask for this work or agree to it, by id. Their latest: ${recent.join(" | ") || "none yet"}`,
      );
    }
    const entries = found.flatMap(({ entry }) => (entry?.type === "captain" ? [entry] : []));
    return entries.sort((a, b) => a.at - b.at);
  }

  private touched(id: string, input: HandOverInput): MainSessionRepository[] {
    const named = (input.repositories ?? []).filter((each) => each.trim());
    if (named.length > 0)
      return [...new Map(named.map((n) => this.repository(id, n)).map((r) => [r.id, r])).values()];
    const all = this.holding(id).repositories;
    if (all.length <= 1) return all;
    // i18n-exempt: a refusal served only to the main session's model
    throw new Error(
      `This session holds several repositories. Name the ones this work touches in repositories: ${all.map((repo) => repo.name).join(", ")}.`,
    );
  }

  /** The validation a fix stands on: this session's own, reported, and answered by the captain since. */
  private validation(id: string, name: string, input: HandOverInput): TaskRecord {
    const { store } = this.options;
    const task = this.ownTask(id, name);
    const validated = store
      .handoversOfTask(task.id)
      .some((kept) => kept.handover.sessionId === id && kept.handover.kind === "validate");
    // i18n-exempt: refusals served only to the main session's model
    if (input.kind !== "change")
      throw new Error("Only a change is validated by an earlier task. Leave validated_by out.");
    if (!validated)
      throw new Error(`${task.key} is not a validation you handed over. Leave validated_by out.`);
    const result = this.resultOf(id, task.id);
    if (result?.type !== "result" || result.outcome !== "done")
      throw new Error(`${task.key} has not brought back a cause yet. Wait for its result.`);
    const answered = input.messages.some((message) => {
      const entry = store.entry(id, message.trim());
      return entry?.type === "captain" && entry.at >= result.at;
    });
    if (!answered)
      throw new Error(
        `The captain has not answered ${task.key}'s findings in the messages you named. Tell them the cause, ask whether it is right, and name the message that confirms it.`,
      );
    return task;
  }

  private ownTask(id: string, name: string): TaskRecord {
    const { store, tasks } = this.options;
    const task = tasks.get(name.trim()) ?? tasks.byKey(name.trim().toUpperCase());
    if (task && store.handoversOfTask(task.id).some((kept) => kept.handover.sessionId === id))
      return task;
    // i18n-exempt: a refusal served only to the main session's model
    throw new Error(
      `${name} is not a task you handed over. Call handed_over without a task to see them.`,
    );
  }

  // i18n-exempt: served only to the main session's model
  private handedOver(id: string, name?: string): string {
    const { store, tasks } = this.options;
    if (name) {
      const task = this.ownTask(id, name);
      // i18n-exempt: served only to the main session's model
      return `${task.key} "${task.title}": ${this.standing(task)}\n\n${task.outcome ?? "It has not reported yet."}`;
    }
    const handovers = store.handoversOf(id, LISTED_HANDOVERS);
    // i18n-exempt: served only to the main session's model
    if (handovers.length === 0) return "You have handed nothing over yet.";
    return handovers
      .map((kept) => {
        const made = kept.taskIds.flatMap((taskId) => tasks.get(taskId) ?? []);
        return [
          `${kept.handover.title} (${kept.handover.kind}, ${new Date(kept.at).toISOString()})`,
          ...(made.length > 0
            ? made.map((task) => `- ${task.key} "${task.title}": ${this.standing(task)}`)
            : // i18n-exempt: served only to the main session's model
              ["- the first mate has made no task of it yet"]),
        ].join("\n");
      })
      .join("\n\n");
  }

  private standing(task: TaskRecord): string {
    const cards = this.options.cards.shown().filter((card) => card.taskId === task.id);
    const state =
      task.status === "open"
        ? // i18n-exempt: served only to the main session's model
          "waiting to start"
        : task.status === "active"
          ? // i18n-exempt: served only to the main session's model
            `in progress${task.activity ? `, ${task.activity}` : ""}`
          : // i18n-exempt: served only to the main session's model
            `closed, ${task.closedReason ?? task.status}`;
    // i18n-exempt: served only to the main session's model
    return cards.length > 0 ? `${state}, with a card waiting on the captain` : state;
  }

  /** The newest result of the task's this session was told. */
  private resultOf(id: string, taskId: string): MainSessionEntry | undefined {
    const { store, tasks } = this.options;
    return [
      `result-${taskId}`,
      ...tasks.reportEntries(taskId).map((each) => `result-${taskId}-${each.eventId}`),
    ]
      .flatMap((entry) => store.entry(id, entry) ?? [])
      .sort((a, b) => a.at - b.at)
      .at(-1);
  }

  /**
   * Reads each handover still open against the task record: its tasks, the
   * results it has not told yet and the cards its tasks wait on. Every
   * entry has one id for one fact, so reading twice tells once.
   */
  private settle(): void {
    const open = this.options.store.openHandovers();
    if (open.length === 0) return;
    const cards = this.options.cards.shown();
    for (const kept of open) {
      try {
        this.settleOne(kept, cards);
      } catch (caught) {
        // i18n-exempt: a log line for developers
        this.options.log(`a handover could not be read: ${String(caught)}`);
      }
    }
    this.watch();
  }

  private watch(): void {
    this.watched = new Set(
      this.options.store.openHandovers().flatMap((kept) => [kept.askId, ...kept.taskIds]),
    );
  }

  private settleOne(kept: KeptHandover, cards: readonly Card[]): void {
    const { store, tasks } = this.options;
    const id = kept.handover.sessionId;
    const { made, successors } = this.tasksOf(kept.askId);
    const added: MainSessionEntry[] = [];
    if (made.some((task) => !kept.taskIds.includes(task.id)))
      added.push(
        store.together(() =>
          store.setHandoverTasks(kept, [
            ...new Set([...kept.taskIds, ...made.map((task) => task.id)]),
          ]),
        ),
      );
    const findings = kept.handover.kind === "validate" || kept.handover.kind === "answer";
    for (const task of made) {
      const closed = task.status === "done" || task.status === "dropped";
      // Work carried on by another task has its result there.
      if (closed && successors.has(task.id)) continue;
      const report = findings
        ? tasks
            .reportEntries(task.id)
            .filter((each) => each.declared.finished)
            .at(-1)
        : undefined;
      if (report) this.result(id, task, `result-${task.id}-${report.eventId}`, "done", added);
      // Findings that came back stand, however their task is closed after.
      if (closed && !report) this.result(id, task, `result-${task.id}`, outcomeOf(task), added);
    }
    const shown = new Set(
      (tasks.capture.getAsk(kept.askId)?.deliveryFacts.entries ?? []).map((each) => each.ref),
    );
    const own = new Set(made.map((task) => task.id));
    for (const card of cards) {
      if (!(card.taskId && own.has(card.taskId)) && !shown.has(card.id)) continue;
      const placed = this.cards.place(card, id);
      if (placed.entry && placed.session === id) added.push(placed.entry);
    }
    const settled =
      made.length > 0 && made.every((task) => task.status === "done" || task.status === "dropped");
    if (settled) store.setSettled(kept.handover.id, true);
    if (added.length === 0) return;
    this.tell(id, added);
    this.conversation(id).poke();
  }

  /** The tasks the first mate made of the message, with whatever carries each on now. */
  private tasksOf(askId: string): { made: TaskRecord[]; successors: Set<string> } {
    const { tasks } = this.options;
    const made = new Map<string, TaskRecord>();
    const successors = new Set<string>();
    const queue = [...tasks.capture.workOfAsk(askId)];
    for (let taskId = queue.shift(); taskId !== undefined; taskId = queue.shift()) {
      const task = made.has(taskId) ? undefined : tasks.get(taskId);
      if (!task) continue;
      made.set(taskId, task);
      const carrier = tasks.graph.carrierOf(taskId)?.id;
      const next = carrier && carrier !== taskId ? carrier : tasks.graph.escalatedTo(taskId).at(-1);
      if (!next) continue;
      successors.add(taskId);
      queue.push(next);
    }
    return { made: [...made.values()], successors };
  }

  /** One result, kept in the conversation and on the session's lane in one write. */
  private result(
    id: string,
    task: TaskRecord,
    entryId: string,
    outcome: "done" | "dropped" | "failed",
    added: MainSessionEntry[],
  ): void {
    const { store, inbox } = this.options;
    const entry: MainSessionEntry = {
      type: "result",
      id: entryId,
      at: this.options.now(),
      taskId: task.id,
      outcome,
    };
    const report = task.outcome ?? "";
    // i18n-exempt: served only to the main session's model
    const body = [
      `[result] ${task.key} "${task.title}": ${outcome === "done" ? "done" : outcome === "failed" ? "it failed" : "it was dropped"}${task.closedReason ? ` (${task.closedReason})` : ", and its task is still open"}.`,
      report
        ? `Its last report, the crew's words:\n${cutText(report, REPORT_MAX)}${report.length > REPORT_MAX ? `\n[cut: handed_over with task ${task.key} reads it whole]` : ""}`
        : "It left no report.",
      "Tell the captain what came of it.",
    ].join("\n");
    const lane = this.lane(id);
    const told = store.together(() => {
      if (!store.add(id, entry)) return false;
      inbox.enqueue(lane, body, entryId, "agent");
      return true;
    });
    if (told) added.push(entry);
  }
}
