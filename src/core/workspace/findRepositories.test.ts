import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { findRepositories } from "./findRepositories";

/** Adding several repositories from one folder (docs/fleet.md). */
function folder(): string {
  const root = scratchDir("find-repositories-");
  for (const path of [
    "shop/web/.git",
    "shop/web/lib/inner/.git",
    "shop/api/.git",
    "docs",
    "node_modules/x/.git",
  ])
    mkdirSync(join(root, path), { recursive: true });
  mkdirSync(join(root, "worktree"));
  writeFileSync(join(root, "worktree", ".git"), "gitdir: elsewhere");
  symlinkSync(join(root, "shop"), join(root, "linked"));
  return root;
}

it("finds each repository once, says which are added, and looks inside none", async () => {
  const root = folder();
  const added = [{ id: "repo-api", path: join(root, "shop/api") }];
  expect(await findRepositories(root, added)).toEqual({
    folder: root,
    found: [
      { path: join(root, "shop/api"), name: "api", repoId: "repo-api" },
      { path: join(root, "shop/web"), name: "web" },
    ],
  });
});

it("offers the folder itself when it is a repository", async () => {
  const root = folder();
  const web = join(root, "shop/web");
  expect((await findRepositories(web, [])).found).toEqual([{ path: web, name: "web" }]);
});

it("says when it stopped early, and when the folder cannot be opened", async () => {
  const root = folder();
  expect(await findRepositories(root, [], { depth: 1, folders: 100, found: 100 })).toMatchObject({
    found: [],
    more: true,
  });
  await expect(findRepositories(join(root, "gone"), [])).rejects.toThrow(/could not be opened/);
});
