import { join } from "node:path";
import { deployRecipeSchema } from "@shared/deploys";
import Database from "better-sqlite3";
import { beforeEach, expect, it } from "vitest";
import { REVERSE_DEPLOYS } from "../../../tests/helpers/migrations";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openDatabase } from "../storage/db";
import { type DeployRun, DeployStore, recipeDigest } from "./deployStore";

// Intent: which version is live on each server, from what a verify proved
// (docs/deploys.md, "History").

const recipe = deployRecipeSchema.parse({
  server: "production",
  production: true,
  steps: { deploy: [{ on: "here", run: "ship" }], verify: [{ on: "here", run: "look" }] },
});
const VERSION = { one: "1".repeat(40), two: "2".repeat(40) };

let store: DeployStore;
let at = 0;
beforeEach(() => {
  store = new DeployStore(openDatabase(scratchDir("deploy-store-")));
  at = 0;
});

function ran(
  version: string,
  change: Partial<DeployRun>,
  outcome: "live" | "rolled-back" | "failed" | "cancelled",
) {
  at += 1;
  const run: DeployRun = {
    id: `run-${at}`,
    taskId: "task",
    repoId: "site",
    server: "production",
    queue: "recipe:site:production",
    kind: "deploy",
    version,
    previous: null,
    recipe,
    recipeDigest: recipeDigest(recipe),
    hostKey: null,
    state: "queued",
    outcome: null,
    steps: {},
    createdAt: at,
    confirmedAt: null,
    endedAt: null,
    ...change,
  };
  store.addRun(run);
  store.end(run.id, outcome, at);
}
const changed = { steps: { deploy: { state: "failed" as const, at: 1 } } };
const live = () => store.live("site", "production");

it("names the newest version a verify proved, and no other project's or server's", () => {
  expect(live()).toBeUndefined();
  ran(VERSION.one, {}, "live");
  ran(VERSION.two, { server: "staging" }, "live");
  ran(VERSION.two, { repoId: "shop" }, "live");
  expect(live()).toMatchObject({ version: VERSION.one });
  expect(live()?.unproven).toBeUndefined();
});

it("says when a later deploy changed the server and proved nothing", () => {
  ran(VERSION.one, {}, "live");
  ran(VERSION.two, {}, "cancelled");
  expect(live()?.unproven).toBeUndefined();
  ran(VERSION.two, changed, "failed");
  expect(live()).toMatchObject({ version: VERSION.one, unproven: VERSION.two });
});

it("names the version gone back to after a rollback", () => {
  ran(VERSION.one, {}, "live");
  ran(VERSION.two, { ...changed, previous: VERSION.one }, "rolled-back");
  expect(live()).toMatchObject({ version: VERSION.one });
  expect(live()?.unproven).toBeUndefined();
});

it("ends a deploy once", () => {
  ran(VERSION.one, {}, "live");
  store.end("run-1", "failed", 9);
  expect(store.run("run-1")).toMatchObject({ outcome: "live", endedAt: 1 });
  expect(store.openRuns()).toEqual([]);
});

it("gives the same digest whatever order a recipe's fields came in, and another for any change", () => {
  const { steps, ...rest } = recipe;
  expect(recipeDigest({ steps, ...rest } as typeof recipe)).toBe(recipeDigest(recipe));
  expect(recipeDigest({ ...recipe, production: false })).not.toBe(recipeDigest(recipe));
  expect(recipeDigest({ ...recipe, automaticRollback: true })).not.toBe(recipeDigest(recipe));
});

it("adds its tables to a record that stops at the main sessions, and a fresh record gets both", () => {
  const tables = (db: ReturnType<typeof openDatabase>) =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => (row as { name: string }).name);
  const added = ["deploy_recipes", "deploy_host_keys", "deploy_runs"];
  const dir = scratchDir("deploy-upgrade-");
  // The record a build with only the main sessions left: the deploys' tables and entry undone.
  const both = openDatabase(dir);
  both.exec(REVERSE_DEPLOYS);
  both.close();
  const before = new Database(join(dir, "firstmate.db"));
  expect(tables(before)).toContain("main_sessions");
  for (const name of added) expect(tables(before)).not.toContain(name);
  before.close();
  for (const at of [dir, scratchDir("deploy-fresh-")]) {
    const db = openDatabase(at);
    expect(tables(db)).toEqual(expect.arrayContaining(["main_sessions", ...added]));
    expect(new DeployStore(db).openRuns()).toEqual([]);
    db.close();
  }
});
