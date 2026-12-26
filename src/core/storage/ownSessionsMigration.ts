/**
 * Sessions the captain makes (docs/main-sessions.md, "A session"): a name,
 * when it was archived, the repositories it holds, and the session an
 * automation rule named for its cards. A row with no name is General's, or
 * one from when each project had one session, which `carryOver`
 * (src/core/mainSession/carryOver.ts) names at the next start: a migration
 * here may not read the original's tables. A repository may be in several
 * sessions; `repo_id` and `rule_id` hold an id alone. `MainSessionStore` is
 * the only writer. Dropping the two tables and the two columns reverses it.
 */
// i18n-exempt: SQL, never shown to a person
export const OWN_SESSIONS = `
  ALTER TABLE main_sessions ADD COLUMN name TEXT;
  ALTER TABLE main_sessions ADD COLUMN archived_at INTEGER;
  CREATE TABLE main_session_repositories (
    session_id TEXT NOT NULL REFERENCES main_sessions (id),
    position INTEGER NOT NULL,
    repo_id TEXT NOT NULL,
    PRIMARY KEY (session_id, repo_id)
  );
  CREATE TABLE main_session_automations (
    rule_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL
  );
`;
