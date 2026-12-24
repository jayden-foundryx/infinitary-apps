import type { AppDatabase } from "./db";

/**
 * Main sessions (docs/main-sessions.md): the captain's conversations, one
 * for each project and a general one. `main_sessions` keeps where each one
 * resumes and how far the captain read it, `main_session_entries` its
 * conversation, and `main_session_handovers` with
 * `main_session_handover_tasks` what it handed to the first mate and the
 * tasks made of it. `MainSessionStore` is the only writer and no published
 * view reads them. An older version never opens them; dropping the four
 * tables reverses it.
 */
export function addMainSessions(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  db.exec(`
    CREATE TABLE main_sessions (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      read_seq INTEGER NOT NULL DEFAULT 0,
      resume_json TEXT
    );
    CREATE TABLE main_session_entries (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      session_id TEXT NOT NULL REFERENCES main_sessions (id),
      type TEXT NOT NULL,
      entry_json TEXT NOT NULL,
      files_json TEXT
    );
    CREATE INDEX main_session_entries_session ON main_session_entries (session_id, seq);
    CREATE INDEX main_session_entries_streaming ON main_session_entries (seq)
      WHERE type = 'reply' AND json_extract(entry_json, '$.streaming') = 1;
    CREATE TABLE main_session_handovers (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES main_sessions (id),
      ask_id TEXT NOT NULL UNIQUE,
      at INTEGER NOT NULL,
      settled INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX main_session_handovers_open ON main_session_handovers (settled, at);
    CREATE INDEX main_session_handovers_session ON main_session_handovers (session_id, at);
    CREATE TABLE main_session_handover_tasks (
      handover_id TEXT NOT NULL REFERENCES main_session_handovers (id),
      task_id TEXT NOT NULL,
      PRIMARY KEY (handover_id, task_id)
    );
    CREATE INDEX main_session_handover_tasks_task ON main_session_handover_tasks (task_id);
  `);
}
