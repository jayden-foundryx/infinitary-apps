/**
 * The deploy tables (docs/deploys.md, docs/saved-data-compatibility.md):
 * recipes with the captain's approval, the host keys the captain trusted, and
 * each deploy's record. They start empty, hold references to secrets and
 * never a value, and `DeployStore` is their only writer; no published view
 * reads them. Dropping the three tables reverses them.
 */
// i18n-exempt: SQL, never shown
export const DEPLOY_TABLES = `
  CREATE TABLE deploy_recipes (
    repo_id TEXT NOT NULL,
    server TEXT NOT NULL,
    approved_json TEXT,
    approved_at INTEGER,
    proposed_json TEXT,
    proposed_by TEXT,
    production INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (repo_id, server)
  );
  CREATE TABLE deploy_host_keys (
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    trusted_at INTEGER NOT NULL,
    PRIMARY KEY (host, port)
  );
  CREATE TABLE deploy_runs (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    repo_id TEXT NOT NULL,
    server TEXT NOT NULL,
    queue TEXT NOT NULL,
    kind TEXT NOT NULL,
    version TEXT NOT NULL,
    previous TEXT,
    recipe_json TEXT NOT NULL,
    host_key TEXT,
    state TEXT NOT NULL,
    outcome TEXT,
    steps_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    confirmed_at INTEGER,
    ended_at INTEGER,
    open INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX deploy_recipes_production ON deploy_recipes (production);
  CREATE INDEX deploy_recipes_waiting ON deploy_recipes (proposed_by);
  CREATE INDEX deploy_runs_open ON deploy_runs (open, created_at);
  CREATE INDEX deploy_runs_task ON deploy_runs (task_id, created_at);
  CREATE INDEX deploy_runs_server ON deploy_runs (repo_id, server, created_at);
  CREATE INDEX deploy_runs_ended ON deploy_runs (repo_id, server, ended_at);`;
