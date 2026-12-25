import { copyFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bootSavedHistoryUnknown } from "@shared/i18n/messages.generated";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALL_VERSIONS, appliedVersions, REVERSE_DEPLOYS } from "../../../tests/helpers/migrations";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { DEPLOY_TABLES } from "../deploys/deployTables";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  type AppDatabase,
  assertSavedDataCompatible,
  DATABASE_VERSION,
  openDatabase,
  schemaHistoryKnown,
} from "./db";
import { FORK_MARK, NUMBERED_FORK_BASE } from "./forkLedger";
import { FORK_MIGRATIONS, type ForkMigration } from "./forkMigrations";
import { addMainSessions } from "./mainSessionMigration";
import { MIGRATIONS } from "./migrations";
import { SAVED_DATA_REFUSAL_MESSAGE } from "./savedDataCompatibility";
import { formatChangeDue, keepRecordBeforeSourceRun, SOURCE_RUN_COPY_DIR } from "./sourceRunCopy";

// Intent: the fork's own migrations never take a number of the original
// project's list, so an update from the original runs every migration it
// brings (docs/saved-data-compatibility.md, "The fork's own migrations").

type Migration = string | ((db: AppDatabase, fresh: boolean) => void);

afterEach(() => {
  vi.doUnmock("./migrations");
  vi.doUnmock("./forkMigrations");
  vi.resetModules();
});

/** A later build: this one with more of the original's migrations, or other fork migrations. */
async function laterBuild(more: { original?: Migration[]; fork?: ForkMigration[] }) {
  vi.resetModules();
  vi.doMock("./migrations", async (actual) => {
    const real = await actual<typeof import("./migrations")>();
    return { ...real, MIGRATIONS: [...real.MIGRATIONS, ...(more.original ?? [])] };
  });
  vi.doMock("./forkMigrations", async (actual) => {
    const real = await actual<typeof import("./forkMigrations")>();
    return { ...real, FORK_MIGRATIONS: [...real.FORK_MIGRATIONS, ...(more.fork ?? [])] };
  });
  return await import("./db");
}

function raw(dir: string): AppDatabase {
  return new Database(join(dir, "firstmate.db"));
}

function edit(dir: string, sql: string): void {
  const db = raw(dir);
  db.exec(sql);
  db.close();
}

function forkRows(db: AppDatabase): unknown[] {
  return db
    .prepare("SELECT position, name, after_version FROM fork_migrations ORDER BY position")
    .all();
}

function schemaOf(db: AppDatabase): unknown[] {
  return db
    .prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
    )
    .all();
}

function bytes(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir)
      .sort()
      .map((name) => [name, readFileSync(join(dir, name)).toString("base64")]),
  );
}

/** Refused by the guard and by the open, with these words and not a byte changed. */
function expectRefused(
  dir: string,
  message: string,
  build = { assertSavedDataCompatible, openDatabase },
) {
  const before = bytes(dir);
  expect(() => build.assertSavedDataCompatible(dir)).toThrow(message);
  expect(() => build.openDatabase(dir)).toThrow(message);
  expect(bytes(dir)).toEqual(before);
}

/** A record as a development build left it when the fork's migrations took the original's numbers. */
function numberedRecord(entries: Migration[]): string {
  const dir = scratchDir("infinitary-fork-numbered-");
  openDatabase(dir, NUMBERED_FORK_BASE).close();
  const db = raw(dir);
  // The base is the whole list until the original grows, and then the fork's own ran too.
  if (NUMBERED_FORK_BASE === DATABASE_VERSION) {
    db.exec("DROP TABLE main_session_automations; DROP TABLE main_session_repositories;");
    db.exec("DROP TABLE main_session_handover_tasks; DROP TABLE main_session_handovers;");
    db.exec("DROP TABLE main_session_entries; DROP TABLE main_sessions;");
    db.exec("DROP TABLE deploy_recipes; DROP TABLE deploy_host_keys; DROP TABLE deploy_runs;");
    db.exec(
      `DROP TABLE fork_migrations; DELETE FROM schema_migrations WHERE version = ${FORK_MARK}`,
    );
  }
  entries.forEach((entry, index) => {
    if (typeof entry === "string") db.exec(entry);
    else entry(db, false);
    db.prepare("INSERT INTO schema_migrations (version) VALUES (?)").run(
      NUMBERED_FORK_BASE + index + 1,
    );
  });
  db.close();
  return dir;
}

const SEED = `
  INSERT INTO main_sessions (id, created_at) VALUES ('main', 1);
  INSERT INTO main_session_entries (id, session_id, type, entry_json) VALUES ('e1', 'main', 'said', '{}');
  INSERT INTO main_session_handovers (id, session_id, ask_id, at) VALUES ('h1', 'main', 'a1', 2);
  INSERT INTO main_session_handover_tasks (handover_id, task_id) VALUES ('h1', 'task-1');
`;
const DEPLOY_SEED =
  "INSERT INTO deploy_recipes (repo_id, server, approved_json) VALUES ('site', 'production', '{}');";

function expectKept(db: AppDatabase): void {
  expect(db.prepare("SELECT handover_id, task_id FROM main_session_handover_tasks").all()).toEqual([
    { handover_id: "h1", task_id: "task-1" },
  ]);
  expect(db.prepare("SELECT id FROM main_session_entries").all()).toEqual([{ id: "e1" }]);
}

describe("the two lists", () => {
  it("keeps the original's list as the original has it", () => {
    // An update from the original that brings migrations raises this number to
    // the original's own count. Nothing else does: a migration of the fork's
    // goes in FORK_MIGRATIONS (forkMigrations.ts).
    expect(MIGRATIONS).toHaveLength(187);
    for (const { run } of FORK_MIGRATIONS) expect(MIGRATIONS).not.toContain(run);
    expect(new Set(FORK_MIGRATIONS.map(({ name }) => name)).size).toBe(FORK_MIGRATIONS.length);
    expect(FORK_MIGRATIONS.slice(0, 2).map(({ name }) => name)).toEqual([
      "main-sessions",
      "deploys",
    ]);
  });

  it("records the fork's by name after the original's, once", () => {
    const dir = scratchDir("infinitary-fork-fresh-");
    for (let start = 0; start < 2; start += 1) {
      const db = openDatabase(dir);
      expect(appliedVersions(db)).toEqual(ALL_VERSIONS);
      expect(forkRows(db)).toEqual(
        FORK_MIGRATIONS.map(({ name }, index) => ({
          position: index + 1,
          name,
          after_version: DATABASE_VERSION,
        })),
      );
      db.close();
    }
  });

  it("makes only tables and indexes of the fork's own, tied to no table of the original's", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    // Alone in an empty database: a migration that needs a table of the original's fails here.
    for (const { run } of FORK_MIGRATIONS) {
      if (typeof run === "string") db.exec(run);
      else run(db);
    }
    const made = db
      .prepare("SELECT type, name FROM sqlite_master WHERE name != 'sqlite_sequence'")
      .all() as { type: string; name: string }[];
    const tables = made.filter(({ type }) => type === "table").map(({ name }) => name);
    expect(tables.length).toBeGreaterThan(0);
    expect(made.filter(({ type }) => type !== "table" && type !== "index")).toEqual([]);
    for (const table of tables)
      for (const key of db.pragma(`foreign_key_list(${table})`) as { table: string }[])
        expect(tables).toContain(key.table);
    db.close();
  });
});

describe("an update from the original", () => {
  it("runs the original's new migrations on a fork record, one that rebuilds a table the fork's rows name included", async () => {
    const rebuildTasksAndRepos = (db: AppDatabase) => {
      for (const table of ["repos", "schedules"]) {
        const { sql } = db
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get(table) as { sql: string };
        db.exec(sql.replace(/^CREATE TABLE\s+"?\w+"?/, `CREATE TABLE ${table}_next`));
        db.exec(`INSERT INTO ${table}_next SELECT * FROM ${table}; DROP TABLE ${table};`);
        db.exec(`ALTER TABLE ${table}_next RENAME TO ${table};`);
      }
      db.exec("ALTER TABLE tasks ADD COLUMN from_the_original TEXT;");
      db.exec("UPDATE tasks SET from_the_original = 'ran';");
    };
    const original: Migration[] = [
      "CREATE TABLE from_the_original (id TEXT PRIMARY KEY)",
      rebuildTasksAndRepos,
    ];
    const dir = scratchDir("infinitary-fork-update-");
    const before = openDatabase(dir);
    seedTask(new TaskService({ db: before }), { id: "task-1", title: "Work", status: "queued" });
    before.exec(SEED + DEPLOY_SEED);
    const forkBefore = forkRows(before);
    before.close();

    const build = await laterBuild({ original });
    const db = build.openDatabase(dir);
    expect(appliedVersions(db)).toEqual([
      ...ALL_VERSIONS,
      DATABASE_VERSION + 1,
      DATABASE_VERSION + 2,
    ]);
    expect(forkRows(db)).toEqual(forkBefore);
    expect(db.prepare("SELECT id, from_the_original FROM tasks").all()).toEqual([
      { id: "task-1", from_the_original: "ran" },
    ]);
    expectKept(db);
    expect(db.prepare("SELECT repo_id FROM deploy_recipes").all()).toEqual([{ repo_id: "site" }]);
    expect(db.pragma("foreign_key_check")).toEqual([]);

    // The same record whichever came first: the fork's tables, or the original's migrations.
    const fresh = build.openDatabase(scratchDir("infinitary-fork-update-fresh-"));
    expect(schemaOf(db)).toEqual(schemaOf(fresh));
    fresh.close();
    db.close();
    // Going back to the build from before the update is refused, as for any newer record.
    expectRefused(dir, SAVED_DATA_REFUSAL_MESSAGE);
  });

  it("runs a fork migration and the original's that arrive together", async () => {
    const dir = scratchDir("infinitary-fork-both-");
    openDatabase(dir).close();
    const build = await laterBuild({
      original: ["CREATE TABLE from_the_original (id TEXT)"],
      fork: [{ name: "later", run: "CREATE TABLE fork_later (id TEXT)" }],
    });
    const db = build.openDatabase(dir);
    expect(appliedVersions(db).at(-1)).toBe(DATABASE_VERSION + 1);
    expect(forkRows(db).at(-1)).toEqual({
      position: FORK_MIGRATIONS.length + 1,
      name: "later",
      after_version: DATABASE_VERSION + 1,
    });
    db.close();
  });

  it("gives a record of the original's own the fork's tables, its newer migrations kept", async () => {
    const original = ["CREATE TABLE from_the_original (id TEXT)"];
    const dir = scratchDir("infinitary-fork-from-original-");
    openDatabase(dir, DATABASE_VERSION - 1).close();
    const build = await laterBuild({ original });
    build.openDatabase(dir, DATABASE_VERSION).close();
    const between = raw(dir);
    expect(
      between.prepare("SELECT name FROM sqlite_master WHERE name = 'fork_migrations'").get(),
    ).toBe(undefined);
    between.close();
    const db = build.openDatabase(dir);
    expect(forkRows(db)).toHaveLength(FORK_MIGRATIONS.length);
    db.close();
  });
});

describe("what is refused before a write", () => {
  it("leaves the original's app refusing a fork record, however long its list grows", () => {
    const dir = scratchDir("infinitary-fork-original-app-");
    const db = openDatabase(dir);
    // `schemaHistoryKnown` is the original's own guard, unchanged.
    for (const known of [DATABASE_VERSION, DATABASE_VERSION + 2, 1_000_000])
      expect(schemaHistoryKnown(db, known)).toBe(false);
    db.close();
  });

  it("refuses a fork migration it does not know, as a newer record", async () => {
    const dir = scratchDir("infinitary-fork-newer-");
    const build = await laterBuild({
      fork: [{ name: "later", run: "CREATE TABLE fork_later (id TEXT)" }],
    });
    build.openDatabase(dir).close();
    expectRefused(dir, SAVED_DATA_REFUSAL_MESSAGE);
  });

  it.each([
    ["the mark gone", `DELETE FROM schema_migrations WHERE version = ${FORK_MARK}`],
    ["the fork's record gone", "DROP TABLE fork_migrations"],
    [
      "both gone with the tables left",
      `DROP TABLE fork_migrations; DELETE FROM schema_migrations WHERE version = ${FORK_MARK}`,
    ],
    ["the fork's record empty", "DELETE FROM fork_migrations"],
    ["an earlier entry missing", "DELETE FROM fork_migrations WHERE name = 'main-sessions'"],
    [
      "the entries in another order",
      "UPDATE fork_migrations SET position = 9 WHERE position = 1; UPDATE fork_migrations SET position = 1 WHERE position = 2; UPDATE fork_migrations SET position = 2 WHERE position = 9",
    ],
    [
      "the original's history shorter than when the fork's ran",
      `DELETE FROM schema_migrations WHERE version = ${DATABASE_VERSION}`,
    ],
  ])("refuses a record with %s, and says it matches no version", (_, sql) => {
    const dir = scratchDir("infinitary-fork-mismatch-");
    openDatabase(dir).close();
    edit(dir, sql);
    expectRefused(dir, bootSavedHistoryUnknown());
    // Nothing will migrate it, so it never replaces the last good copy.
    expect(formatChangeDue(dir)).toBe(false);
  });

  it("refuses a fork record it cannot read", () => {
    const dir = scratchDir("infinitary-fork-unreadable-");
    openDatabase(dir).close();
    edit(dir, "DROP TABLE fork_migrations; CREATE TABLE fork_migrations (something TEXT)");
    expectRefused(dir, SAVED_DATA_REFUSAL_MESSAGE);
  });
});

describe("a development record that ran the fork's migrations under numbers", () => {
  it.each([
    { through: "the main sessions", entries: [addMainSessions], carried: ["main-sessions"] },
    {
      through: "the deploys",
      entries: [addMainSessions, DEPLOY_TABLES],
      carried: ["main-sessions", "deploys"],
    },
  ])("carries one over that stopped at $through, its rows kept", ({ entries, carried }) => {
    const dir = numberedRecord(entries);
    edit(dir, SEED);
    expect(formatChangeDue(dir)).toBe(true);
    const db = openDatabase(dir);
    expect(appliedVersions(db)).toEqual(ALL_VERSIONS);
    expect(forkRows(db)).toEqual(
      FORK_MIGRATIONS.map(({ name }, index) => ({
        position: index + 1,
        name,
        after_version: carried.includes(name) ? NUMBERED_FORK_BASE : DATABASE_VERSION,
      })),
    );
    expectKept(db);
    const fresh = openDatabase(scratchDir("infinitary-fork-numbered-fresh-"));
    expect(schemaOf(db)).toEqual(schemaOf(fresh));
    fresh.close();
    db.close();
    expect(formatChangeDue(dir)).toBe(false);
  });

  it("then runs the original's migrations that took those numbers", async () => {
    const dir = numberedRecord([addMainSessions, DEPLOY_TABLES]);
    edit(dir, SEED);
    const build = await laterBuild({
      original: ["CREATE TABLE original_one (id TEXT)", "CREATE TABLE original_two (id TEXT)"],
    });
    const db = build.openDatabase(dir);
    expect(appliedVersions(db)).toHaveLength(DATABASE_VERSION + 2);
    for (const table of ["original_one", "original_two"])
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    expectKept(db);
    db.close();
  });

  it("refuses one whose tables or numbers are not exactly what those builds left", () => {
    const next = NUMBERED_FORK_BASE + 1;
    const wrong: [Migration[], string][] = [
      // The deploys alone, as a branch had them before the main sessions came in.
      [[DEPLOY_TABLES], ""],
      [[addMainSessions, DEPLOY_TABLES], "ALTER TABLE deploy_runs ADD COLUMN extra TEXT"],
      [[addMainSessions, DEPLOY_TABLES], "DROP INDEX deploy_runs_open"],
      [[addMainSessions, DEPLOY_TABLES], "DROP TABLE deploy_host_keys"],
      [[addMainSessions, DEPLOY_TABLES], "DELETE FROM schema_migrations WHERE version = 40"],
      [[addMainSessions, DEPLOY_TABLES], `DELETE FROM schema_migrations WHERE version = ${next}`],
      [[addMainSessions, DEPLOY_TABLES, "SELECT 1"], ""],
      // Numbers with one table set, and the other's rows never made.
      [[addMainSessions, "SELECT 1"], ""],
    ];
    for (const [entries, sql] of wrong) {
      const dir = numberedRecord(entries);
      if (sql) edit(dir, sql);
      expectRefused(dir, bootSavedHistoryUnknown());
    }
  });

  it("is a copy to go back to before the carry", () => {
    const dir = numberedRecord([addMainSessions, DEPLOY_TABLES]);
    expect(keepRecordBeforeSourceRun(dir, copyFileSync)).not.toBeNull();
    openDatabase(dir).close();
    const kept = raw(join(dir, SOURCE_RUN_COPY_DIR));
    expect(appliedVersions(kept)).toHaveLength(NUMBERED_FORK_BASE + 2);
    kept.close();
  });
});

it("keeps a source-run copy before a build that brings only a fork migration", () => {
  const dir = scratchDir("infinitary-fork-copy-");
  openDatabase(dir).close();
  expect(formatChangeDue(dir)).toBe(false);
  edit(dir, REVERSE_DEPLOYS);
  expect(formatChangeDue(dir)).toBe(true);
  openDatabase(dir).close();
  expect(formatChangeDue(dir)).toBe(false);
});
