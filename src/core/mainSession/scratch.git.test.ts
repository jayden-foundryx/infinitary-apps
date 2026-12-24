import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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
  const own = scratchDir("main-session-copies-");
  const copies = join(own, "copies");
  const staging = join(own, "staging");
  const repo = { id: "repo-12345678", name: "../my app", path: project };

  const first = await scratchCopy(repo, copies, staging);
  expect(first.made).toBe(true);
  expect(first.dir.startsWith(`${copies}/`)).toBe(true);
  expect(first.dir).not.toContain("..");
  expect(readFileSync(join(first.dir, "page.txt"), "utf8")).toBe("as committed\n");
  expect(git(first.dir, "remote")).toBe("");

  writeFileSync(join(first.dir, "sketch.txt"), "an idea\n");
  git(first.dir, "add", ".");
  git(first.dir, "commit", "-m", "sketch");
  expect(await scratchCopy(repo, copies, staging)).toEqual({ dir: first.dir, made: false });
  expect(existsSync(join(first.dir, "sketch.txt"))).toBe(true);
  // The project itself is as it was.
  expect(git(project, "log", "--format=%s")).toBe("init");
  expect(readFileSync(join(project, "page.txt"), "utf8")).toBe("being edited\n");
});

/** Git's own local clone names each object file twice, so a write through one would change both. */
it("shares no file with the project, and never clones through a link left in its place", async () => {
  const project = scratchDir("main-session-project-");
  git(project, "init", "--initial-branch=main");
  writeFileSync(join(project, "page.txt"), "as committed\n");
  git(project, "add", ".");
  git(project, "commit", "-m", "init");
  const own = scratchDir("main-session-copies-");
  const copies = join(own, "copies");
  const staging = join(own, "staging");
  const repo = { id: "repo-12345678", name: "app", path: project };
  const { dir } = await scratchCopy(repo, copies, staging);
  const objects = join(dir, ".git", "objects");
  const files = readdirSync(objects, { recursive: true, encoding: "utf8" })
    .map((name) => statSync(join(objects, name)))
    .filter((facts) => facts.isFile());
  expect(files.length).toBeGreaterThan(0);
  expect(files.every((facts) => facts.nlink === 1)).toBe(true);
  expect(readdirSync(staging)).toEqual([]);

  // A link where the next copy goes leads the clone nowhere.
  const elsewhere = join(own, "elsewhere");
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(copies, "other-repo-876"));
  await expect(
    scratchCopy({ id: "repo-87654321", name: "other", path: project }, copies, staging),
  ).rejects.toThrow("Something else stands at");
  expect(readdirSync(elsewhere)).toEqual([]);
});
