import {
  type DeployOutcome,
  type DeployRecipe,
  type DeployState,
  type DeployStep,
  deployRecipeSchema,
} from "@shared/deploys";
import { canonical, sha256 } from "../secrets/custody";
import type { AppDatabase } from "../storage/db";
import { prepared } from "../storage/statements";

/** The key a recipe is approved by: any change to it is another recipe. */
export function recipeDigest(recipe: DeployRecipe): string {
  return sha256(canonical({ kind: "deploy-recipe", recipe }));
}

export type SavedRecipe = {
  repoId: string;
  server: string;
  approved?: DeployRecipe;
  /** Waits for the captain's yes; nothing runs from it. */
  proposed?: DeployRecipe;
  proposedBy?: string;
};

export type StepRecord = { state: "running" | "passed" | "failed"; at: number; why?: string };

export type DeployRun = {
  id: string;
  taskId: string;
  repoId: string;
  server: string;
  /** What one deploy at a time is counted by: the machine's address, or the recipe when it names none. */
  queue: string;
  kind: "deploy" | "rollback";
  /** The version this puts live. */
  version: string;
  /** The version live before it, when the app recorded one. */
  previous: string | null;
  recipe: DeployRecipe;
  recipeDigest: string;
  /** The server's host key this run connects to, once read and trusted. */
  hostKey: string | null;
  state: DeployState;
  outcome: DeployOutcome | null;
  steps: Partial<Record<DeployStep, StepRecord>>;
  createdAt: number;
  confirmedAt: number | null;
  endedAt: number | null;
};

type RecipeRow = {
  repo_id: string;
  server: string;
  approved_json: string | null;
  proposed_json: string | null;
  proposed_by: string | null;
};

type RunRow = {
  id: string;
  task_id: string;
  repo_id: string;
  server: string;
  queue: string;
  kind: DeployRun["kind"];
  version: string;
  previous: string | null;
  recipe_json: string;
  host_key: string | null;
  state: DeployState;
  outcome: DeployOutcome | null;
  steps_json: string;
  created_at: number;
  confirmed_at: number | null;
  ended_at: number | null;
};

function parsed(json: string | null): DeployRecipe | undefined {
  if (!json) return undefined;
  try {
    const recipe = deployRecipeSchema.safeParse(JSON.parse(json));
    return recipe.success ? recipe.data : undefined;
  } catch {
    return undefined;
  }
}

function runOf(row: RunRow): DeployRun | undefined {
  const recipe = parsed(row.recipe_json);
  if (!recipe) return undefined;
  return {
    id: row.id,
    taskId: row.task_id,
    repoId: row.repo_id,
    server: row.server,
    queue: row.queue,
    kind: row.kind,
    version: row.version,
    previous: row.previous,
    recipe,
    recipeDigest: recipeDigest(recipe),
    hostKey: row.host_key,
    state: row.state,
    outcome: row.outcome,
    steps: JSON.parse(row.steps_json) as DeployRun["steps"],
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    endedAt: row.ended_at,
  };
}

/**
 * Deploy recipes, the host keys the captain trusted, and every deploy
 * (docs/deploys.md): the one writer of `deploy_recipes`, `deploy_host_keys`
 * and `deploy_runs`. It keeps references to secrets, never a value, and no
 * output. A production confirm is never written here: it lives in memory, so
 * a row alone cannot allow a deploy.
 */
export class DeployStore {
  constructor(private readonly db: AppDatabase) {}

  recipe(repoId: string, server: string): SavedRecipe | undefined {
    // i18n-exempt: SQL
    return this.recipes("repo_id = ? AND server = ?", repoId, server)[0];
  }

  /** A project's recipes, by server name. */
  recipesOf(repoId: string): SavedRecipe[] {
    // i18n-exempt: SQL
    return this.recipes("repo_id = ? ORDER BY server", repoId);
  }

  /** Every approved recipe marked production, in every project. */
  production(): DeployRecipe[] {
    return this.recipes("production = 1").flatMap(({ approved }) => (approved ? [approved] : []));
  }

  /** Every recipe that waits for the captain's answer. */
  waiting(): SavedRecipe[] {
    return this.recipes("proposed_by > ''").filter((saved) => saved.proposed);
  }

  private recipes(where: string, ...values: string[]): SavedRecipe[] {
    // i18n-exempt: SQL
    const rows = prepared(this.db, `SELECT * FROM deploy_recipes WHERE ${where}`).all(
      ...values,
    ) as RecipeRow[];
    return rows.map((row) => {
      const approved = parsed(row.approved_json);
      const proposed = parsed(row.proposed_json);
      return {
        repoId: row.repo_id,
        server: row.server,
        ...(approved ? { approved } : {}),
        ...(proposed ? { proposed } : {}),
        ...(proposed && row.proposed_by ? { proposedBy: row.proposed_by } : {}),
      };
    });
  }

  propose(repoId: string, recipe: DeployRecipe, taskId: string): void {
    prepared(
      this.db,
      // i18n-exempt: SQL
      `INSERT INTO deploy_recipes (repo_id, server, proposed_json, proposed_by) VALUES (?, ?, ?, ?)
       ON CONFLICT (repo_id, server) DO UPDATE SET
         proposed_json = excluded.proposed_json, proposed_by = excluded.proposed_by`,
    ).run(repoId, recipe.server, JSON.stringify(recipe), taskId);
  }

  /** The captain's yes to exactly this recipe. */
  approve(repoId: string, recipe: DeployRecipe, at: number): void {
    prepared(
      this.db,
      // i18n-exempt: SQL
      `UPDATE deploy_recipes SET approved_json = ?, approved_at = ?, production = ?, proposed_json = NULL, proposed_by = NULL
       WHERE repo_id = ? AND server = ?`,
    ).run(JSON.stringify(recipe), at, recipe.production ? 1 : 0, repoId, recipe.server);
  }

  dropProposal(repoId: string, server: string): void {
    prepared(
      this.db,
      // i18n-exempt: SQL
      "UPDATE deploy_recipes SET proposed_json = NULL, proposed_by = NULL WHERE repo_id = ? AND server = ?",
    ).run(repoId, server);
  }

  hostKey(host: string, port: number): string | undefined {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL
      "SELECT fingerprint FROM deploy_host_keys WHERE host = ? AND port = ?",
    ).get(host.toLowerCase(), port) as { fingerprint: string } | undefined;
    return row?.fingerprint;
  }

  trustHostKey(host: string, port: number, fingerprint: string, at: number): void {
    prepared(
      this.db,
      // i18n-exempt: SQL
      `INSERT INTO deploy_host_keys (host, port, fingerprint, trusted_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (host, port) DO UPDATE SET fingerprint = excluded.fingerprint, trusted_at = excluded.trusted_at`,
    ).run(host.toLowerCase(), port, fingerprint, at);
  }

  addRun(run: DeployRun): void {
    prepared(
      this.db,
      // i18n-exempt: SQL
      `INSERT INTO deploy_runs
         (id, task_id, repo_id, server, queue, kind, version, previous, recipe_json, state, steps_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      run.id,
      run.taskId,
      run.repoId,
      run.server,
      run.queue,
      run.kind,
      run.version,
      run.previous,
      JSON.stringify(run.recipe),
      run.state,
      JSON.stringify(run.steps),
      run.createdAt,
    );
  }

  run(id: string): DeployRun | undefined {
    // i18n-exempt: SQL
    return this.runs("WHERE id = ?", id)[0];
  }

  /** A task's newest deploy, open or ended. */
  newestOf(taskId: string): DeployRun | undefined {
    // i18n-exempt: SQL
    return this.runs("WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", taskId)[0];
  }

  /** Every deploy not ended, oldest first. */
  openRuns(): DeployRun[] {
    // i18n-exempt: SQL
    return this.runs("WHERE open = 1 ORDER BY created_at, rowid");
  }

  /** A project's deploys to one server, newest first. */
  history(repoId: string, server: string, count = 20): DeployRun[] {
    return this.runs(
      // i18n-exempt: SQL
      "WHERE repo_id = ? AND server = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
      repoId,
      server,
      count,
    );
  }

  /**
   * The version live on a server as far as the app's own deploys prove, and
   * the newest version a later deploy put there without proving it.
   */
  live(
    repoId: string,
    server: string,
  ): { version: string; at: number; unproven?: string } | undefined {
    let unproven: string | undefined;
    const ended = this.runs(
      // i18n-exempt: SQL
      "WHERE repo_id = ? AND server = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC, rowid DESC LIMIT 500",
      repoId,
      server,
    );
    for (const run of ended) {
      const version =
        run.outcome === "live"
          ? run.version
          : run.outcome === "rolled-back"
            ? run.previous
            : undefined;
      if (version) return { version, at: run.endedAt ?? 0, ...(unproven ? { unproven } : {}) };
      if (run.steps.deploy || run.steps.rollback) unproven ??= run.version;
    }
    return undefined;
  }

  move(
    id: string,
    to: {
      state?: DeployState;
      hostKey?: string;
      previous?: string | null;
      steps?: DeployRun["steps"];
      confirmedAt?: number;
    },
  ): void {
    const run = this.run(id);
    if (!run || run.state === "ended") return;
    prepared(
      this.db,
      // i18n-exempt: SQL
      "UPDATE deploy_runs SET state = ?, host_key = ?, previous = ?, steps_json = ?, confirmed_at = ? WHERE id = ?",
    ).run(
      to.state ?? run.state,
      to.hostKey ?? run.hostKey,
      to.previous === undefined ? run.previous : to.previous,
      JSON.stringify(to.steps ?? run.steps),
      to.confirmedAt ?? run.confirmedAt,
      id,
    );
  }

  end(id: string, outcome: DeployOutcome, at: number): void {
    prepared(
      this.db,
      // i18n-exempt: SQL
      "UPDATE deploy_runs SET state = 'ended', open = 0, outcome = ?, ended_at = ? WHERE id = ? AND open = 1",
    ).run(outcome, at, id);
  }

  private runs(where: string, ...values: (string | number)[]): DeployRun[] {
    // i18n-exempt: SQL
    return (prepared(this.db, `SELECT * FROM deploy_runs ${where}`).all(...values) as RunRow[])
      .map(runOf)
      .filter((run): run is DeployRun => run !== undefined);
  }
}
