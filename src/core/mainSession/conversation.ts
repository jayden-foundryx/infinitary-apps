import { randomUUID } from "node:crypto";
import type { CutOff } from "@shared/authFailure";
import type { FmUsage } from "@shared/events";
import type { MainSessionEntry, SessionOffer } from "@shared/mainSession";
import { renderWake } from "../orchestrator/wakes";
import type { ModelSession, SessionEvent, SessionImage } from "../session/session";
import type { InboxRow, InboxStore } from "../storage/inboxStore";
import type { MainSessionStore } from "./store";

/** How often a reply being written reaches the views. */
const DRAFT_PUSH_MS = 250;
/** Rows one turn takes at once. */
const TURN_ROWS = 20;

/** A session opened for a conversation, with what its first turn must be told. */
export type OpenedMainSession = {
  session: ModelSession;
  accountId?: string;
  model: { provider: string; id: string };
  /** The model, account and repositories it was opened on: another one opens it anew. */
  key: string;
  /** What it may read now, told before its first turn (`sessionPlaceWords`). */
  place?: string;
  /** The recent conversation, when the model itself remembers none of it. */
  recap?: string;
};

export type MainConversationHost = {
  store: MainSessionStore;
  inbox: InboxStore;
  now: () => number;
  /** Opens or resumes the model session on the model that answers now. */
  open(id: string): Promise<OpenedMainSession>;
  /** What `open` would open now; undefined while no model can answer. */
  key(id: string): string | undefined;
  /** Whether no turn may run now: its account cannot serve, or the session is archived. */
  paused(id: string): boolean;
  pictures(row: InboxRow): SessionImage[];
  /** What changed about what a row says since it was written, told after its words. */
  since(row: InboxRow): string;
  /** Whether a row is the captain's own message, which joins a running turn. */
  fromCaptain(row: InboxRow): boolean;
  changed(id: string, entries: MainSessionEntry[]): void;
  usage(id: string, opened: OpenedMainSession, usage: FmUsage): void;
  cutOff(accountId: string, cutOff: CutOff): void;
  log(line: string): void;
};

type ReplyEntry = Extract<MainSessionEntry, { type: "reply" }>;

/**
 * One main session's running conversation (docs/main-sessions.md, "A
 * turn"): its lane's rows become turns of its model session, the captain's
 * messages join the turn already running, and what the model writes becomes
 * one reply entry. A row is acknowledged only once a turn that read it
 * ended, so nothing said to it is lost to a failure, a quit or a crash.
 */
export class MainConversation {
  private opened: OpenedMainSession | undefined;
  private unsubscribe: (() => void) | undefined;
  private running: Promise<void> | undefined;
  /** The rows the running turn was given, and the steers among them by their words. */
  private turnRows: number[] = [];
  private steers = new Map<number, string>();
  private stopped = false;
  /** What it may read shrank: the open session ends, and a turn cut for it runs again. */
  private narrowing = false;
  private disposed = false;
  private failure: { error: string; cutOff?: CutOff } | undefined;
  private reply: { entry: ReplyEntry; closed: string[]; open: string; saved: boolean } | undefined;
  private draftTimer: ReturnType<typeof setTimeout> | undefined;
  private background = false;
  private idleSince: number;
  /** Why the last turn could not run, until one does. */
  trouble: string | undefined;

  constructor(
    readonly id: string,
    readonly lane: string,
    private readonly host: MainConversationHost,
  ) {
    this.idleSince = host.now();
  }

  working(): boolean {
    return this.running !== undefined;
  }

  /** The reply being written, as it stands now. */
  draft(): ReplyEntry | undefined {
    return this.reply?.saved ? this.reply.entry : undefined;
  }

  /** New input reached the lane: a captain's message joins the running turn, else a turn starts. */
  poke(): void {
    if (this.disposed) return;
    if (this.running) {
      void this.steerWaiting();
      return;
    }
    if (this.host.paused(this.id) || this.due(1).length === 0) return;
    this.running = this.run().finally(() => {
      this.running = undefined;
      this.idleSince = this.host.now();
      this.host.changed(this.id, []);
      // What arrived during the turn, and what it did not read.
      this.poke();
    });
    this.host.changed(this.id, []);
  }

  /** Cuts the running turn; what it had read counts as answered. */
  async stop(): Promise<void> {
    if (!this.running) return;
    this.stopped = true;
    await this.opened?.session.abort();
    await this.running;
  }

  /**
   * A repository was taken out: the model session that could read it ends
   * now, and what a running turn was asked is asked again without it. The
   * conversation and what was written of the reply stay.
   */
  async narrow(): Promise<void> {
    if (!this.running) {
      this.close();
      return;
    }
    this.narrowing = true;
    await this.opened?.session.abort();
    await this.running;
  }

  /** Puts a suggested session on the reply being written. */
  offer(offer: SessionOffer): void {
    this.write((reply) => {
      reply.entry = { ...reply.entry, offer };
    }, true);
  }

  /** Lets a session go that has said nothing for `idleMs`; its next turn resumes it. */
  rest(idleMs: number): void {
    if (this.running || !this.opened || this.background) return;
    if (this.host.now() - this.idleSince >= idleMs) this.close();
  }

  /** The app is stopping: rows in flight stay so, and the next start hands them over again. */
  async dispose(): Promise<void> {
    this.disposed = true;
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.finishReply();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    const session = this.opened?.session;
    this.opened = undefined;
    if (!session) return;
    await session.detach();
    session.dispose();
  }

  private due(limit: number): InboxRow[] {
    return this.host.inbox.pending(this.lane, this.host.now(), { limit });
  }

  private words(row: InboxRow): string {
    return `${renderWake(row)}${this.host.since(row)}`;
  }

  private close(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.opened?.session.dispose();
    this.opened = undefined;
    this.background = false;
  }

  private async ensure(): Promise<OpenedMainSession> {
    if (this.opened && this.opened.key !== this.host.key(this.id) && !this.background) this.close();
    if (this.opened) return this.opened;
    const opened = await this.host.open(this.id);
    if (this.disposed) {
      opened.session.dispose();
      throw new Error("The app is stopping.");
    }
    this.opened = opened;
    this.unsubscribe = opened.session.subscribe((event) => this.hear(event));
    void opened.session.closed().then(() => {
      if (this.opened === opened) this.close();
    });
    return opened;
  }

  private async run(): Promise<void> {
    const { inbox } = this.host;
    this.stopped = false;
    let opened: OpenedMainSession;
    try {
      opened = await this.ensure();
    } catch (caught) {
      if (this.disposed) return;
      this.trouble = wordsOf(caught);
      // i18n-exempt: a log line for developers
      this.host.log(`${this.lane} could not open: ${this.trouble}`);
      inbox.releaseAfterProviderFailure(this.due(TURN_ROWS).map((row) => row.id));
      return;
    }
    if (this.endNarrowed()) return;
    const rows = this.due(TURN_ROWS);
    if (rows.length === 0) return;
    this.turnRows = rows.map((row) => row.id);
    this.steers.clear();
    this.failure = undefined;
    inbox.markDelivered(this.turnRows);
    if (this.stopped) {
      inbox.ack(this.turnRows);
      this.turnRows = [];
      return;
    }
    const text = [opened.recap, opened.place, ...rows.map((row) => this.words(row))]
      .filter(Boolean)
      .join("\n\n");
    try {
      const images = rows.flatMap((row) => this.host.pictures(row));
      await opened.session.prompt(text, images.length > 0 ? images : undefined);
    } catch (caught) {
      this.failure ??= { error: wordsOf(caught) };
    }
    if (this.disposed) return;
    this.finishReply();
    if (this.narrowing) {
      // Whatever it had read is asked again; a steer it never took is among the rows.
      opened.session.takeUndeliveredSteers();
      inbox.reparkUndelivered(this.turnRows);
      this.turnRows = [];
      const resume = opened.session.resume();
      if (resume) this.host.store.setResume(this.id, resume);
      this.endNarrowed();
      return;
    }
    const unread = this.unreadSteers(opened.session);
    const read = this.turnRows.filter((row) => !unread.includes(row));
    this.turnRows = [];
    const resume = opened.session.resume();
    if (resume) this.host.store.setResume(this.id, resume);
    if (this.stopped || !this.failure) {
      opened.recap = undefined;
      opened.place = undefined;
      this.trouble = undefined;
      inbox.ack(read);
      inbox.reparkUndelivered(unread);
      inbox.answered(this.lane);
      inbox.endOutage(this.lane);
      return;
    }
    const { error, cutOff } = this.failure;
    this.trouble = error;
    if (cutOff && opened.accountId) this.host.cutOff(opened.accountId, cutOff);
    inbox.releaseAfterProviderFailure(
      [...read, ...unread],
      cutOff?.resetsAt !== undefined ? { notBefore: cutOff.resetsAt } : {},
    );
  }

  private endNarrowed(): boolean {
    if (!this.narrowing) return false;
    this.narrowing = false;
    this.close();
    return true;
  }

  /** Steers the run ended without reading, matched by their words to the rows they came from. */
  private unreadSteers(session: ModelSession): number[] {
    const left = [...session.takeUndeliveredSteers()];
    return [...this.steers].flatMap(([row, words]) => {
      const at = left.indexOf(words);
      if (at === -1) return [];
      left.splice(at, 1);
      return [row];
    });
  }

  private async steerWaiting(): Promise<void> {
    const session = this.opened?.session;
    if (!session?.isStreaming() || this.stopped) return;
    for (const row of this.due(TURN_ROWS).filter((each) => this.host.fromCaptain(each))) {
      const words = this.words(row);
      this.host.inbox.markDelivered([row.id]);
      this.turnRows.push(row.id);
      this.steers.set(row.id, words);
      // What it writes from here answers the newer message, so it is an entry after it.
      this.finishReply();
      try {
        const images = this.host.pictures(row);
        await session.steer(words, images.length > 0 ? images : undefined);
      } catch {
        this.steers.delete(row.id);
        this.turnRows = this.turnRows.filter((id) => id !== row.id);
        this.host.inbox.reparkUndelivered([row.id]);
        return;
      }
    }
  }

  private hear(event: SessionEvent): void {
    switch (event.type) {
      case "assistant_delta":
        this.write((reply) => {
          reply.open += event.text;
        });
        return;
      case "turn_closed":
        if (event.text || this.reply?.open)
          this.write((reply) => {
            const words = event.text || reply.open;
            reply.open = "";
            if (words.trim()) reply.closed.push(words.trim());
          }, true);
        return;
      case "turn_failed":
        this.failure ??= {
          error: event.error,
          ...(event.cutOff ? { cutOff: event.cutOff } : {}),
        };
        return;
      case "turn_end":
        if (event.usage && this.opened) this.host.usage(this.id, this.opened, event.usage);
        return;
      case "background_work_changed":
        this.background = (event.count ?? 0) > 0;
        return;
    }
  }

  private write(
    change: (reply: NonNullable<MainConversation["reply"]>) => void,
    keep = false,
  ): void {
    this.reply ??= {
      entry: { type: "reply", id: randomUUID(), at: this.host.now(), text: "", streaming: true },
      closed: [],
      open: "",
      saved: false,
    };
    const reply = this.reply;
    change(reply);
    const text = [...reply.closed, reply.open].filter((part) => part.trim()).join("\n\n");
    if (!text) return;
    reply.entry = { ...reply.entry, text };
    if (!reply.saved) {
      reply.saved = true;
      this.host.store.add(this.id, reply.entry);
    } else if (keep) {
      this.host.store.replace(reply.entry);
    }
    this.draftTimer ??= setTimeout(() => {
      this.draftTimer = undefined;
      const draft = this.draft();
      if (draft) this.host.changed(this.id, [draft]);
    }, DRAFT_PUSH_MS);
  }

  private finishReply(): void {
    const reply = this.reply;
    this.reply = undefined;
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = undefined;
    if (!reply?.saved) return;
    const entry = { ...reply.entry, streaming: false };
    this.host.store.replace(entry);
    this.host.changed(this.id, [entry]);
  }
}

function wordsOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
