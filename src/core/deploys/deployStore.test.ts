import { deployRecipeSchema } from "@shared/deploys";
import { beforeEach, expect, it } from "vitest";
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
