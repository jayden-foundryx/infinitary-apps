import { DEPLOY_TABLES } from "../deploys/deployTables";
import type { AppDatabase } from "./db";
import { addMainSessions } from "./mainSessionMigration";
import { OWN_SESSIONS } from "./ownSessionsMigration";

/**
 * The migrations this fork adds to userData/firstmate.db, kept apart from
 * the original project's list (migrations.ts), whose saved numbers are
 * places in that one list: an entry of the fork's there would take the
 * number of the original's next one (docs/saved-data-compatibility.md, "The
 * fork's own migrations"). These run after every one of the original's and
 * are saved by name in `fork_migrations` (forkLedger.ts).
 *
 * A name is never changed, reused, moved or removed, and a new entry goes at
 * the end. An entry stands on its own: it makes and changes only the fork's
 * tables and their indexes, and declares no foreign key, trigger or view
 * over a table of the original's, since the original may rebuild that table
 * in a later update.
 */
export type ForkMigration = {
  readonly name: string;
  readonly run: string | ((db: AppDatabase) => void);
};

export const FORK_MIGRATIONS: readonly ForkMigration[] = [
  // The captain's main sessions; its own comment says what and how to undo it.
  { name: "main-sessions", run: addMainSessions },
  // Deploy recipes, trusted host keys and deploys; its own comment says what and how to undo it.
  { name: "deploys", run: DEPLOY_TABLES },
  // Sessions the captain makes; its own comment says what and how to undo it.
  { name: "own-sessions", run: OWN_SESSIONS },
];
