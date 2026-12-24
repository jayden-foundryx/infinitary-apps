import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { scratchCopy } from "./scratch";

vi.setConfig({ testTimeout: 10_000 });

const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
    { encoding: "utf8" },
  ).trim();

/** A main session's sketch folder (docs/main-sessions.md, "What it can reach"). */
it("copies what is committed, with nowhere to push, and keeps a sketch already there", async () => {
  const project = scratchDir("main-session-project-");
  git(project, "init", "--initial-branch=main");
  writeFileSync(join(project, "page.txt"), "as committed\n");
  git(project, "add", ".");
  git(project, "commit", "-m", "init");
  writeFileSync(join(project, "page.txt"), "being edited\n");
  const copies = join(scratchDir("main-session-copies-"), "copies");
  const repo = { id: "repo-12345678", name: "../my app", path: project };

  const first = await scratchCopy(repo, copies);
  expect(first.made).toBe(true);
  expect(first.dir.startsWith(`${copies}/`)).toBe(true);
  expect(first.dir).not.toContain("..");
  expect(readFileSync(join(first.dir, "page.txt"), "utf8")).toBe("as committed\n");
  expect(git(first.dir, "remote")).toBe("");

  writeFileSync(join(first.dir, "sketch.txt"), "an idea\n");
  git(first.dir, "add", ".");
  git(first.dir, "commit", "-m", "sketch");
  expect(await scratchCopy(repo, copies)).toEqual({ dir: first.dir, made: false });
  expect(existsSync(join(first.dir, "sketch.txt"))).toBe(true);
  // The project itself is as it was.
  expect(git(project, "log", "--format=%s")).toBe("init");
  expect(readFileSync(join(project, "page.txt"), "utf8")).toBe("being edited\n");
});
