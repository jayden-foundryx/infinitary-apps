import { type AttachmentRef, attachmentRefSchema } from "@shared/attachments";
import {
  type Handover,
  type MainSessionEntry,
  type MainSessionPage,
  mainSessionEntrySchema,
} from "@shared/mainSession";
import { z } from "zod";
import type { MessageFile } from "../overflow";
import type { SessionResume } from "../session/session";
import type { AppDatabase } from "../storage/db";
import { prepared } from "../storage/statements";

/** A handover as the record keeps it: the message the first mate was given, and the tasks made of it. */
export type KeptHandover = {
  handover: Handover;
  askId: string;
  at: number;
  settled: boolean;
  taskIds: string[];
};

/** A file one of the captain's messages brought; a message from before the rest was kept has only the first two. */
export type KeptFile = Pick<MessageFile, "name" | "path"> & {
  kind?: MessageFile["kind"];
  bytes?: number;
  sha256?: string;
  /** Pasted with no name of its own (`MessageFile`). */
  pasted?: true;
  /** A file that stays where it is: the computer that holds it. */
  computer?: string;
  computerId?: string;
};

/** What one of the captain's messages brought: kept pictures, and files by where their copy stands. */
export type KeptWith = { pictures: AttachmentRef[]; files: KeptFile[] };

const keptWithSchema = z.object({
  pictures: z.array(attachmentRefSchema),
  files: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      kind: z.enum(["text", "file", "reference"]).optional(),
      bytes: z.number().optional(),
      sha256: z.string().optional(),
      pasted: z.literal(true).optional(),
      computer: z.string().optional(),
      computerId: z.string().optional(),
    }),
  ),
});

const resumeSchema = z.discriminatedUnion("backend", [
  z.object({ backend: z.literal("pi"), sessionFile: z.string() }),
  z.object({ backend: z.literal("claude"), sessionId: z.string() }),
  z.object({ backend: z.literal("antigravity"), sessionId: z.string() }),
]);

const parsed = (json: string): MainSessionEntry => mainSessionEntrySchema.parse(JSON.parse(json));

/** One of the captain's own messages. */
export type CaptainEntry = Extract<MainSessionEntry, { type: "captain" }>;

/** One session as the record keeps it. */
export type KeptSession = {
  id: string;
  /** Absent for General, and for a row `carryOver` has not named yet. */
  name?: string;
  createdAt: number;
  archivedAt?: number;
  repositoryIds: string[];
};

type SessionRow = {
  id: string;
  created_at: number;
  name: string | null;
  archived_at: number | null;
};

type HandoverRow = { id: string; session_id: string; ask_id: string; at: number; settled: number };

/**
 * The one writer of the main sessions' tables (`addMainSessions`). It keeps
 * the conversation a view draws; the model's own transcript stays the
 * backend's (`resume`). Nothing here prunes a conversation.
 */
export class MainSessionStore {
  constructor(private readonly db: AppDatabase) {}

  /** Several writes that stand or fall together; other stores of this database may write inside. */
  together<T>(write: () => T): T {
    return this.db.transaction(write)();
  }

  /** Makes sure a row stands for General, which exists before anything is said there. */
  open(id: string, at: number): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "INSERT OR IGNORE INTO main_sessions (id, created_at) VALUES (?, ?)").run(
      id,
      at,
    );
  }

  ids(): string[] {
    // i18n-exempt: SQL, never shown to a person
    const rows = prepared(this.db, "SELECT id FROM main_sessions ORDER BY created_at").all();
    return (rows as { id: string }[]).map((row) => row.id);
  }

  /** Whether a session the captain made, or General once it was used, stands. */
  has(id: string): boolean {
    // i18n-exempt: SQL, never shown to a person
    return prepared(this.db, "SELECT 1 FROM main_sessions WHERE id = ?").get(id) !== undefined;
  }

  /** Every session on the record, archived ones included, newest first. */
  sessions(): KeptSession[] {
    // i18n-exempt: SQL, never shown to a person
    const rows = prepared(
      this.db,
      "SELECT id, created_at, name, archived_at FROM main_sessions ORDER BY created_at DESC, rowid DESC",
    ).all() as SessionRow[];
    return rows.map((row) => this.keptSession(row));
  }

  session(id: string): KeptSession | undefined {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(
      this.db,
      "SELECT id, created_at, name, archived_at FROM main_sessions WHERE id = ?",
    ).get(id) as SessionRow | undefined;
    return row && this.keptSession(row);
  }

  private keptSession(row: SessionRow): KeptSession {
    const held = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT repo_id FROM main_session_repositories WHERE session_id = ? ORDER BY position",
    ).all(row.id) as { repo_id: string }[];
    return {
      id: row.id,
      ...(row.name !== null ? { name: row.name } : {}),
      createdAt: row.created_at,
      ...(row.archived_at !== null ? { archivedAt: row.archived_at } : {}),
      repositoryIds: held.map((each) => each.repo_id),
    };
  }

  /** Makes a session, or gives a row `carryOver` found its name and repositories. */
  save(session: KeptSession): void {
    this.together(() => {
      this.open(session.id, session.createdAt);
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "UPDATE main_sessions SET name = ?, archived_at = ? WHERE id = ?").run(
        session.name ?? null,
        session.archivedAt ?? null,
        session.id,
      );
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "DELETE FROM main_session_repositories WHERE session_id = ?").run(
        session.id,
      );
      const add = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "INSERT INTO main_session_repositories (session_id, position, repo_id) VALUES (?, ?, ?)",
      );
      session.repositoryIds.forEach((repo, position) => {
        add.run(session.id, position, repo);
      });
    });
  }

  /** Drops a row nothing was ever said in; one that holds anything stays. */
  dropUnused(id: string): boolean {
    return (
      prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        `DELETE FROM main_sessions WHERE id = @id
           AND NOT EXISTS (SELECT 1 FROM main_session_entries WHERE session_id = @id)
           AND NOT EXISTS (SELECT 1 FROM main_session_handovers WHERE session_id = @id)`,
      ).run({ id }).changes > 0
    );
  }

  /** The session each automation rule named for its cards, by the rule's id. */
  automations(): { ruleId: string; sessionId: string }[] {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT rule_id, session_id FROM main_session_automations",
    ).all() as { rule_id: string; session_id: string }[];
    return rows.map((row) => ({ ruleId: row.rule_id, sessionId: row.session_id }));
  }

  automationSession(ruleId: string): string | undefined {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT session_id FROM main_session_automations WHERE rule_id = ?",
    ).get(ruleId) as { session_id: string } | undefined;
    return row?.session_id;
  }

  setAutomationSession(ruleId: string, sessionId: string | null): void {
    if (sessionId === null)
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "DELETE FROM main_session_automations WHERE rule_id = ?").run(ruleId);
    else
      prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        `INSERT INTO main_session_automations (rule_id, session_id) VALUES (?, ?)
         ON CONFLICT (rule_id) DO UPDATE SET session_id = excluded.session_id`,
      ).run(ruleId, sessionId);
  }

  resume(id: string): SessionResume | undefined {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT resume_json FROM main_sessions WHERE id = ?").get(id) as
      | { resume_json: string | null }
      | undefined;
    if (!row?.resume_json) return undefined;
    const read = resumeSchema.safeParse(JSON.parse(row.resume_json));
    return read.success ? read.data : undefined;
  }

  setResume(id: string, resume: SessionResume | undefined): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE main_sessions SET resume_json = ? WHERE id = ?").run(
      resume ? JSON.stringify(resume) : null,
      id,
    );
  }

  /** Adds an entry once: false when its id already stands, and nothing changes. */
  add(sessionId: string, entry: MainSessionEntry, kept?: KeptWith): boolean {
    return (
      prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        `INSERT OR IGNORE INTO main_session_entries (id, session_id, type, entry_json, files_json)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        entry.id,
        sessionId,
        entry.type,
        JSON.stringify(entry),
        kept && kept.pictures.length + kept.files.length > 0 ? JSON.stringify(kept) : null,
      ).changes > 0
    );
  }

  replace(entry: MainSessionEntry): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE main_session_entries SET entry_json = ? WHERE id = ?").run(
      JSON.stringify(entry),
      entry.id,
    );
  }

  entry(sessionId: string, id: string): MainSessionEntry | undefined {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT entry_json FROM main_session_entries WHERE id = ? AND session_id = ?",
    ).get(id, sessionId) as { entry_json: string } | undefined;
    return row ? parsed(row.entry_json) : undefined;
  }

  /**
   * The captain's messages of one conversation that were passed on to a
   * card's author, in the order they were sent. It reads that conversation
   * through, so a caller asks it for a rare question and keeps the answer.
   */
  passedOn(sessionId: string): CaptainEntry[] {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT entry_json FROM main_session_entries
       WHERE session_id = ? AND type = 'captain'
         AND json_type(entry_json, '$.passed') IS NOT NULL ORDER BY seq`,
    ).all(sessionId) as { entry_json: string }[];
    return rows.flatMap((row) => {
      const entry = parsed(row.entry_json);
      return entry.type === "captain" ? [entry] : [];
    });
  }

  /** Whether a line in a card's thread is one a main session passed on. */
  passedLine(cardId: string, line: number): boolean {
    return this.ids().some((id) =>
      this.passedOn(id).some((entry) =>
        entry.passed?.some((pass) => pass.cardId === cardId && pass.line === line),
      ),
    );
  }

  /** Whether the first mate's message is one a main session handed over. */
  handedOverAsk(askId: string): boolean {
    return (
      prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT 1 FROM main_session_handovers WHERE ask_id = ? LIMIT 1",
      ).get(askId) !== undefined
    );
  }

  /** The ids of the cards whose entries begin with `prefix`, in the order they were added. */
  cardsUnder(sessionId: string, prefix: string): string[] {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT entry_json FROM main_session_entries
       WHERE id >= ? AND id < ? AND session_id = ? AND type = 'card' ORDER BY seq`,
    ).all(prefix, `${prefix}\u{10ffff}`, sessionId) as { entry_json: string }[];
    return rows.flatMap((row) => {
      const entry = parsed(row.entry_json);
      return entry.type === "card" ? [entry.cardId] : [];
    });
  }

  /** The captain's newest message in a conversation. */
  lastFromCaptain(sessionId: string): MainSessionEntry | undefined {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT entry_json FROM main_session_entries
       WHERE session_id = ? AND type = 'captain' ORDER BY seq DESC LIMIT 1`,
    ).get(sessionId) as { entry_json: string } | undefined;
    return row && parsed(row.entry_json);
  }

  /** What one of the captain's messages brought with it. */
  keptWith(id: string): KeptWith {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT files_json FROM main_session_entries WHERE id = ?").get(
      id,
    ) as { files_json: string | null } | undefined;
    const read = row?.files_json ? keptWithSchema.safeParse(JSON.parse(row.files_json)) : undefined;
    return read?.success ? read.data : { pictures: [], files: [] };
  }

  /** Replies a quit or crash cut while they were written: their words stand as they were kept. */
  closeStreaming(): void {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT entry_json FROM main_session_entries
       WHERE type = 'reply' AND json_extract(entry_json, '$.streaming') = 1`,
    ).all() as { entry_json: string }[];
    for (const row of rows) {
      const entry = parsed(row.entry_json);
      if (entry.type === "reply") this.replace({ ...entry, streaming: false });
    }
  }

  page(sessionId: string, limit: number, before?: string): MainSessionPage {
    const from = before
      ? (prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT seq FROM main_session_entries WHERE id = ? AND session_id = ?",
        ).get(before, sessionId) as { seq: number } | undefined)
      : { seq: Number.MAX_SAFE_INTEGER };
    // An entry this conversation never held has nothing before it.
    if (!from) return { entries: [], hasMore: false };
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT entry_json FROM main_session_entries
       WHERE session_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
    ).all(sessionId, from.seq, limit + 1) as { entry_json: string }[];
    return {
      entries: rows
        .slice(0, limit)
        .reverse()
        .map((row) => parsed(row.entry_json)),
      hasMore: rows.length > limit,
    };
  }

  /**
   * Entries other than the captain's own that arrived since they last read
   * it. Cards that came one after another count once, so a rule that raises
   * many is one thing to look at.
   */
  unread(id: string): number {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT COUNT(*) AS unread FROM (
         SELECT e.type AS type, LAG(e.type) OVER (ORDER BY e.seq) AS before
         FROM main_session_entries e JOIN main_sessions s ON s.id = e.session_id
         WHERE e.session_id = ? AND e.seq > s.read_seq)
       WHERE type <> 'captain' AND NOT (type = 'card' AND before IS 'card')`,
    ).get(id) as { unread: number };
    return row.unread;
  }

  markRead(id: string): void {
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `UPDATE main_sessions SET read_seq = COALESCE(
         (SELECT MAX(seq) FROM main_session_entries WHERE session_id = main_sessions.id), 0)
       WHERE id = ?`,
    ).run(id);
  }

  addHandover(handover: Handover, askId: string, at: number): MainSessionEntry {
    const entry = { type: "handover" as const, id: handover.id, at, handover, taskIds: [] };
    this.add(handover.sessionId, entry);
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "INSERT INTO main_session_handovers (id, session_id, ask_id, at) VALUES (?, ?, ?, ?)",
    ).run(handover.id, handover.sessionId, askId, at);
    return entry;
  }

  private kept(row: HandoverRow): KeptHandover | undefined {
    const entry = this.entry(row.session_id, row.id);
    if (entry?.type !== "handover") return undefined;
    return {
      handover: entry.handover,
      askId: row.ask_id,
      at: row.at,
      settled: row.settled === 1,
      taskIds: entry.taskIds,
    };
  }

  /**
   * Settings' purge: every conversation and what each handed over. The
   * sessions themselves stay, as the projects do: names, repositories and
   * the automations that name them are the captain's setup.
   */
  purge(): void {
    this.together(() => {
      for (const table of [
        "main_session_handover_tasks",
        "main_session_handovers",
        "main_session_entries",
      ])
        prepared(this.db, `DELETE FROM ${table}`).run();
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "UPDATE main_sessions SET read_seq = 0, resume_json = NULL").run();
    });
  }

  handover(id: string): KeptHandover | undefined {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT * FROM main_session_handovers WHERE id = ?").get(id) as
      | HandoverRow
      | undefined;
    return row && this.kept(row);
  }

  handoversOfTask(taskId: string): KeptHandover[] {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT h.* FROM main_session_handovers h
       JOIN main_session_handover_tasks t ON t.handover_id = h.id WHERE t.task_id = ? ORDER BY h.at`,
    ).all(taskId) as HandoverRow[];
    return rows.flatMap((row) => this.kept(row) ?? []);
  }

  /** The tasks a session's handovers made, in the order they were handed over. */
  tasksOf(sessionId: string): string[] {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT t.task_id AS id FROM main_session_handovers h
       JOIN main_session_handover_tasks t ON t.handover_id = h.id
       WHERE h.session_id = ? ORDER BY h.at, t.rowid`,
    ).all(sessionId) as { id: string }[];
    return [...new Set(rows.map((row) => row.id))];
  }

  /**
   * Of a session's tasks, those whose tokens are its own: a task two
   * sessions handed over counts in the one whose handover came first.
   */
  countedTasksOf(sessionId: string): string[] {
    return this.tasksOf(sessionId).filter(
      (taskId) => this.handoversOfTask(taskId)[0]?.handover.sessionId === sessionId,
    );
  }

  /** Handovers whose work still runs, or with none made of them yet. */
  openHandovers(): KeptHandover[] {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT * FROM main_session_handovers WHERE settled = 0 ORDER BY at",
    ).all() as HandoverRow[];
    return rows.flatMap((row) => this.kept(row) ?? []);
  }

  /** One conversation's handovers, newest first. */
  handoversOf(sessionId: string, limit: number): KeptHandover[] {
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT * FROM main_session_handovers WHERE session_id = ? ORDER BY at DESC LIMIT ?",
    ).all(sessionId, limit) as HandoverRow[];
    return rows.flatMap((row) => this.kept(row) ?? []);
  }

  /** The tasks made of a handover, on its entry and in the index results are found by. */
  setHandoverTasks(kept: KeptHandover, taskIds: string[]): MainSessionEntry {
    const entry = {
      type: "handover" as const,
      id: kept.handover.id,
      at: kept.at,
      handover: kept.handover,
      taskIds,
    };
    this.replace(entry);
    const link = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "INSERT OR IGNORE INTO main_session_handover_tasks (handover_id, task_id) VALUES (?, ?)",
    );
    for (const taskId of taskIds) link.run(kept.handover.id, taskId);
    return entry;
  }

  setSettled(id: string, settled: boolean): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE main_session_handovers SET settled = ? WHERE id = ?").run(
      settled ? 1 : 0,
      id,
    );
  }
}
