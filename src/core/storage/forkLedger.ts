import Database from "better-sqlite3";
import type { AppDatabase } from "./db";
import { FORK_MIGRATIONS, type ForkMigration } from "./forkMigrations";

/**
 * The record of the fork's own migrations, beside the original's numbered
 * one (docs/saved-data-compatibility.md, "The fork's own migrations").
 * `fork_migrations` holds each by name, in the order it ran, with how many
 * of the original's had run by then. A database that holds one also holds
 * `FORK_MARK` in the original's `schema_migrations`: the original's app
 * accepts only the numbers of its own list, so it refuses a database whose
 * tables it does not know rather than opening it beside them.
 */
export const FORK_MARK = -1;

/**
 * Development builds first ran the fork's two migrations as the original's
 * next numbers. This is how many entries the original's list had then; it is
 * a fact about those builds and never moves with an update.
 */
export const NUMBERED_FORK_BASE = 187;
const NUMBERED_FORK_NAMES = ["main-sessions", "deploys"] as const;

export type SavedHistory =
  /** This build may open it; `numbered` names the fork migrations to carry over from numbers. */
  | { kind: "known"; pending: boolean; numbered: readonly string[] }
  /** It names a migration this build does not have. */
  | { kind: "newer" }
  /** Its two records contradict each other, or its fork tables are of no build this one knows. */
  | { kind: "mismatched" };

type SchemaEntry = { type: string; name: string; tbl_name: string; sql: string | null };

function schemaEntries(db: AppDatabase): SchemaEntry[] {
  return (
    db
      // i18n-exempt: SQL, never shown
      .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name")
      .all() as SchemaEntry[]
  );
}

function runOne(db: AppDatabase, migration: ForkMigration): void {
  if (typeof migration.run === "string") db.exec(migration.run);
  else migration.run(db);
}

/** What the first `count` numbered fork migrations made, built in memory from the migrations. */
function numberedSchema(count: number): SchemaEntry[] {
  const db = new Database(":memory:");
  try {
    for (const name of NUMBERED_FORK_NAMES.slice(0, count)) {
      const migration = FORK_MIGRATIONS.find((entry) => entry.name === name);
      if (!migration) throw new Error(`No fork migration is named ${name}.`);
      runOne(db, migration);
    }
    return schemaEntries(db);
  } finally {
    db.close();
  }
}

/**
 * The fork migrations a database without a fork record already ran under
 * numbers: none for a database of the original's, or null when it holds
 * tables of the fork's names that are not exactly what those builds left.
 */
function numberedForkMigrations(
  db: AppDatabase,
  versions: readonly number[],
): readonly string[] | null {
  const tables = new Set(numberedSchema(NUMBERED_FORK_NAMES.length).map((entry) => entry.tbl_name));
  // `sqlite_sequence` is SQLite's own table, which any AUTOINCREMENT table brings.
  tables.delete("sqlite_sequence");
  const ours = (entries: SchemaEntry[]) => entries.filter((entry) => tables.has(entry.tbl_name));
  const held = JSON.stringify(ours(schemaEntries(db)));
  if (held === "[]") return [];
  for (let count = NUMBERED_FORK_NAMES.length; count > 0; count -= 1) {
    if (versions.length !== NUMBERED_FORK_BASE + count) continue;
    if (versions.some((version, index) => version !== index + 1)) continue;
    if (JSON.stringify(ours(numberedSchema(count))) === held)
      return NUMBERED_FORK_NAMES.slice(0, count);
  }
  return null;
}

/**
 * What a database's two records say to a build whose original list has
 * `known` entries. Reads only, so the guard asks it of a private copy before
 * anything is written. The caller has checked that `schema_migrations` is there.
 */
export function readSavedHistory(db: AppDatabase, known: number): SavedHistory {
  const all =
    // i18n-exempt: SQL, never shown
    (
      db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as {
        version: number;
      }[]
    ).map((row) => row.version);
  const marked = all.includes(FORK_MARK);
  const versions = all.filter((version) => version !== FORK_MARK);
  const missing = (upTo: number) => {
    const applied = new Set(versions);
    for (let version = 1; version <= upTo; version += 1) if (!applied.has(version)) return true;
    return false;
  };
  const inList = (version: number) => version >= 1 && version <= known;
  const hasRecord = db
    // i18n-exempt: SQL, never shown
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fork_migrations'")
    .get();

  if (!hasRecord) {
    if (marked) return { kind: "mismatched" };
    // Read before the numbers are judged: a numbered fork entry is past the
    // end of a list that has not grown since, and inside one that has.
    const numbered = numberedForkMigrations(db, versions);
    if (numbered === null) return { kind: "mismatched" };
    if (numbered.length > 0) return { kind: "known", pending: true, numbered };
    if (!versions.every(inList)) return { kind: "newer" };
    return {
      kind: "known",
      pending: missing(known) || FORK_MIGRATIONS.length > 0,
      numbered,
    };
  }

  const rows = db
    // i18n-exempt: SQL, never shown
    .prepare("SELECT position, name, after_version FROM fork_migrations ORDER BY position")
    .all() as { position: number; name: string; after_version: number }[];
  if (!versions.every(inList)) return { kind: "newer" };
  if (rows.some((row) => !FORK_MIGRATIONS.some((entry) => entry.name === row.name)))
    return { kind: "newer" };
  const newest = versions.at(-1) ?? 0;
  const agrees = rows.every(
    (row, index) =>
      row.position === index + 1 &&
      row.name === FORK_MIGRATIONS[index]?.name &&
      Number.isInteger(row.after_version) &&
      row.after_version <= newest &&
      row.after_version >= (rows[index - 1]?.after_version ?? 1),
  );
  if (!marked || rows.length === 0 || !agrees) return { kind: "mismatched" };
  return {
    kind: "known",
    pending: missing(known) || rows.length < FORK_MIGRATIONS.length,
    numbered: [],
  };
}

function recordFork(db: AppDatabase, name: string, afterVersion: number): void {
  db.exec(
    // i18n-exempt: SQL, never shown
    `CREATE TABLE IF NOT EXISTS fork_migrations (
      position INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      after_version INTEGER NOT NULL
    )`,
  );
  // i18n-exempt: SQL, never shown
  db.prepare("INSERT INTO fork_migrations (name, after_version) VALUES (?, ?)").run(
    name,
    afterVersion,
  );
  // i18n-exempt: SQL, never shown
  db.prepare("INSERT OR IGNORE INTO schema_migrations (version) VALUES (?)").run(FORK_MARK);
}

/**
 * Moves the fork's numbered entries to their own record, in one step, so the
 * original's migrations of those numbers run. The tables stay as they are.
 */
export function carryNumberedForkMigrations(db: AppDatabase, numbered: readonly string[]): void {
  if (numbered.length === 0) return;
  db.transaction(() => {
    // i18n-exempt: SQL, never shown
    db.prepare("DELETE FROM schema_migrations WHERE version > ?").run(NUMBERED_FORK_BASE);
    for (const name of numbered) recordFork(db, name, NUMBERED_FORK_BASE);
  })();
}

/** Runs each fork migration the database has not had, once `afterVersion` of the original's have run. */
export function runForkMigrations(db: AppDatabase, afterVersion: number): void {
  const hasRecord = db
    // i18n-exempt: SQL, never shown
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fork_migrations'")
    .get();
  const done = new Set(
    hasRecord
      ? // i18n-exempt: SQL, never shown
        (db.prepare("SELECT name FROM fork_migrations").all() as { name: string }[]).map(
          (row) => row.name,
        )
      : [],
  );
  for (const migration of FORK_MIGRATIONS) {
    if (done.has(migration.name)) continue;
    db.transaction(() => {
      runOne(db, migration);
      recordFork(db, migration.name, afterVersion);
    })();
  }
}
