import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Takes an update from the original project, as a branch to review
 * (docs/upstream-updates.md). In a separate worktree it merges the
 * original's default branch into a new branch from the fork's main and
 * reports what that brings.
 *
 *   node scripts/upstream-update.ts [--report <file>] [--open-pull-request]
 *
 * With `--open-pull-request` a merge with no conflict is pushed as a dated
 * branch and offered as a pull request with the report. It never pushes to
 * main, merges a pull request, resolves a conflict or runs beside
 * uncommitted work. `--upstream <url>` reads another original and `--onto
 * <ref>` merges into another start; the second only reports.
 *
 * What the original wrote is data here: git merges it and this script reads
 * text out of it. No hook, script, install or test of the merged tree runs,
 * and the report quotes paths, names and versions, never its commit messages.
 *
 * Exit codes: 0 nothing new or a clean merge, 1 refused or failed, 3 conflicts.
 */

export const UPSTREAM_URL = "https://github.com/infinitary-labs/infinitary-apps";
export const BRANCH_PREFIX = "upstream-update/";
const LISTED_MAX = 60;
const BODY_MAX = 60_000;
const MIGRATIONS_FILE = "src/core/storage/migrations.ts";
const CONTRACT_FILE = "docs/contract.json";

/** The parts of the app this fork changed on purpose, where a clean merge can still read wrong. */
export const FORK_AREAS: Readonly<Record<string, readonly string[]>> = {
  "Home screen": [
    "src/renderer/src/home/",
    "src/renderer/src/character/",
    "src/renderer/src/app/stage",
    "src/renderer/src/app/App.tsx",
    "src/renderer/src/app/Home",
    "src/renderer/src/app/strip",
  ],
  Board: ["src/renderer/src/tasks/", "src/shared/board", "docs/task-board.md"],
  "Main sessions": ["src/core/mainSession/", "src/shared/mainSession", "docs/main-sessions.md"],
  Deploys: [
    "src/core/deploys/",
    "src/shared/deploys",
    "src/core/axi/deploy",
    "resources/runbooks/deploys/",
    "docs/deploys.md",
  ],
  "Data folders": [
    "src/core/storage/",
    "src/core/paths.ts",
    "src/core/folderMove/",
    "src/main/userDataDir",
    "src/main/releaseDataNotice",
    "src/shared/userDataFolders",
    "docs/saved-data-compatibility.md",
  ],
};

/** Files a generator writes, and the word tables, which both sides change in nearly every update. */
const GENERATED =
  /\.generated\.|\.lproj\/|\/res\/values|\/i18n\/messages\/|\/copy\/glossary\/|^docs\/contract\.json$/;

export class Refused extends Error {}

/** The entries of an exported array, each as its code with comments left out and spaces evened. */
export function listEntries(source: string, name: string): string[] | null {
  const start = source.search(new RegExp(`export const ${name}\\b[^=]*=\\s*\\[`));
  if (start < 0) return null;
  let at = source.indexOf("[", source.indexOf("=", start)) + 1;
  const entries: string[] = [];
  let entry = "";
  let depth = 0;
  const flush = () => {
    const text = entry.replace(/\s+/g, " ").trim();
    if (text) entries.push(text);
    entry = "";
  };
  /** Copies one quoted text whole; a template's `${ }` is read as code, so its own quotes end where they should. */
  const quoted = (from: number): number => {
    const quote = source[from];
    let here = from + 1;
    while (here < source.length && source[here] !== quote) {
      if (source[here] === "\\") here += 2;
      else if (quote === "`" && source.startsWith("${", here)) {
        let braces = 1;
        here += 2;
        while (here < source.length && braces > 0) {
          const char = source[here] as string;
          if ("'\"`".includes(char)) here = quoted(here);
          else {
            if (char === "{") braces += 1;
            if (char === "}") braces -= 1;
            here += 1;
          }
        }
      } else here += 1;
    }
    return here + 1;
  };
  while (at < source.length) {
    const char = source[at] as string;
    if (source.startsWith("//", at)) {
      const end = source.indexOf("\n", at);
      at = end < 0 ? source.length : end;
    } else if (source.startsWith("/*", at)) {
      const end = source.indexOf("*/", at);
      at = end < 0 ? source.length : end + 2;
    } else if ("'\"`".includes(char)) {
      const end = quoted(at);
      entry += source.slice(at, end);
      at = end;
    } else {
      if (char === "]" && depth === 0) {
        flush();
        return entries;
      }
      if (char === "," && depth === 0) flush();
      else entry += char;
      if ("([{".includes(char)) depth += 1;
      if (")]}".includes(char)) depth -= 1;
      at += 1;
    }
  }
  return null;
}

/**
 * The entries of an exported list in the file at `path`, with each `...OTHER`
 * replaced by that list's own entries from the file it is imported from. Null
 * when any part cannot be read, since a wrong count is worse than none.
 */
export function fullList(
  read: (path: string) => string | null,
  path: string,
  name: string,
): string[] | null {
  const source = read(path);
  const entries = source === null ? null : listEntries(source, name);
  if (source === null || entries === null) return null;
  const all: string[] = [];
  for (const entry of entries) {
    if (!entry.startsWith("...")) {
      all.push(entry);
      continue;
    }
    const other = /^\.\.\.\s*(\w+)$/.exec(entry)?.[1];
    if (!other || other === name) return null;
    const from = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](\.[^"']*)["']/g)].find(
      (match) => (match[1] as string).split(",").some((each) => each.trim() === other),
    )?.[2];
    if (!from) return null;
    const file = posix.join(posix.dirname(path), from.replace(/\.ts$/, ""));
    const inner = fullList(read, `${file}.ts`, other);
    if (!inner) return null;
    all.push(...inner);
  }
  return all;
}

/** Text of the original's, safe in a report: one code span that mentions nobody and closes nothing. */
export function code(text: string): string {
  const clean = text.replace(/[^\x20-\x7e]|`/g, "?");
  return `\`${clean.length > 160 ? `${clean.slice(0, 160)}...` : clean}\``;
}

function list(items: readonly string[], none: string, most = LISTED_MAX): string {
  if (items.length === 0) return `${none}\n`;
  const shown = items.slice(0, most).map((item) => `- ${item}`);
  if (items.length > most) shown.push(`- and ${items.length - most} more`);
  return `${shown.join("\n")}\n`;
}

/** The facts read from the three trees: where the two sides last met, the fork's and the original's. */
export type Sides = {
  read: (side: "met" | "fork" | "original", path: string) => string | null;
  /** Paths each side changed since they met. */
  forkChanged: readonly string[];
  originalChanged: readonly string[];
  /** Lines each side added since they met, for the names of new tables. */
  added: (side: "fork" | "original") => string;
};

function migrationReport(sides: Sides): string {
  const entries = (side: "met" | "fork" | "original") =>
    fullList((path) => sides.read(side, path), MIGRATIONS_FILE, "MIGRATIONS");
  const met = entries("met");
  const fork = entries("fork");
  const original = entries("original");
  if (!met || !fork || !original)
    return `**The migration list could not be read. Compare ${code(MIGRATIONS_FILE)} by hand before anything else.**\n`;
  const lines: string[] = [];
  const brought = original.length - met.length;
  lines.push(
    brought > 0
      ? `${brought} new, numbers ${met.length + 1} to ${original.length}:\n\n${list(
          original
            .slice(met.length)
            .map((entry, index) => `${met.length + 1 + index}: ${code(entry)}`),
          "",
        )}`
      : "No new migration.\n",
  );
  const rewritten = met.flatMap((entry, index) => (original[index] === entry ? [] : [index + 1]));
  if (rewritten.length > 0)
    lines.push(
      `**The original wrote ${rewritten.length} of its released migrations differently: ${rewritten.join(", ")}.** Each may be the same step moved to another file, or a real change. Read them first: a saved record that ran the earlier one will not run it again.\n`,
    );
  if (fork.length !== met.length || fork.some((entry, index) => entry !== met[index]))
    lines.push(
      `**This fork's copy of the original's list is not the original's. A migration of the fork's belongs in ${code("src/core/storage/forkMigrations.ts")}, or it takes the number of one of the original's.**\n`,
    );
  const tables = (side: "fork" | "original") =>
    new Set(
      [...sides.added(side).matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)/gi)].map((match) =>
        (match[1] as string).toLowerCase(),
      ),
    );
  const forkTables = tables("fork");
  const both = [...tables("original")].filter((table) => forkTables.has(table));
  if (both.length > 0)
    lines.push(`**Both sides add a table named ${both.map(code).join(", ")}.**\n`);
  const steps = sides.originalChanged.filter(
    (path) => /migrat/i.test(path) && path !== MIGRATIONS_FILE && !/\.test\.ts$/.test(path),
  );
  if (steps.length > 0) lines.push(`Changed migration code:\n\n${list(steps.map(code), "")}`);
  return lines.join("\n");
}

function contractReport(sides: Sides): string {
  const version = (side: "met" | "fork" | "original") => {
    try {
      const value: unknown = JSON.parse(sides.read(side, CONTRACT_FILE) ?? "").protocolVersion;
      return typeof value === "string" || typeof value === "number" ? String(value) : "unread";
    } catch {
      return "unread";
    }
  };
  const [met, fork, original] = [version("met"), version("fork"), version("original")];
  const line = `Last shared ${code(met)}, this fork ${code(fork)}, the original ${code(original)}.\n`;
  if (fork === met || original === met) return line;
  return `${line}\n**Both sides moved the version, so the same number can name two contracts. Give the merged one a version above both (${code("docs/contract.md")}).**\n`;
}

type Package = Record<string, unknown>;

function dependencyReport(sides: Sides): string {
  const parse = (side: "met" | "original"): Package => {
    try {
      return JSON.parse(sides.read(side, "package.json") ?? "{}") as Package;
    } catch {
      return {};
    }
  };
  const [met, original] = [parse("met"), parse("original")];
  const table = (from: Package, field: string) =>
    (typeof from[field] === "object" && from[field] !== null ? from[field] : {}) as Record<
      string,
      unknown
    >;
  const changes: string[] = [];
  const compare = (field: string, names?: readonly string[]) => {
    const [before, after] = [table(met, field), table(original, field)];
    for (const name of names ?? [...new Set([...Object.keys(before), ...Object.keys(after)])]) {
      if (before[name] === after[name]) continue;
      changes.push(
        `${field}: ${code(name)} ${before[name] === undefined ? "added" : code(String(before[name]))} to ${after[name] === undefined ? "removed" : code(String(after[name]))}`,
      );
    }
  };
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
    "engines",
  ])
    compare(field);
  if (met.packageManager !== original.packageManager)
    changes.push(`packageManager: ${code(String(original.packageManager))}`);
  // These run on the computer that installs, before anyone reads the merged code.
  compare("scripts", ["preinstall", "install", "postinstall", "prepare"]);
  const files = sides.originalChanged.filter((path) =>
    /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.\w+)$|^patches\//.test(
      path,
    ),
  );
  return `${list(changes, "No version changed.")}\n${list(files.map(code), "No package file changed.")}`;
}

/** Everything the report says beyond the merge itself. */
export function changeReport(sides: Sides): string {
  const forkChanged = new Set(sides.forkChanged);
  const both = sides.originalChanged.filter((path) => forkChanged.has(path));
  const written = both.filter((path) => !GENERATED.test(path));
  const areas = Object.entries(FORK_AREAS).flatMap(([area, prefixes]) => {
    const touched = sides.originalChanged.filter((path) =>
      prefixes.some((prefix) => path.startsWith(prefix)),
    );
    return touched.length === 0
      ? []
      : [`### ${area} (${touched.length})\n\n${list(touched.map(code), "")}`];
  });
  const workflows = sides.originalChanged.filter((path) => path.startsWith(".github/"));
  // GitHub starts a workflow it has not seen as turned on, whatever the others are set to.
  const workflow = (path: string) =>
    /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) &&
    sides.read("fork", path) === null &&
    sides.read("original", path) !== null
      ? `${code(path)}: **new here, so it starts turned on, from the push of its branch if it runs on one**`
      : code(path);
  return [
    `## New migrations\n\n${migrationReport(sides)}`,
    `## Contract version\n\n${contractReport(sides)}`,
    `## Dependencies\n\n${dependencyReport(sides)}`,
    `## Workflows and repository settings\n\n${list(workflows.map(workflow), "None changed.")}`,
    `## Files both sides changed (${both.length})\n\n${list(written.map(code), "None written by hand.")}\n${both.length - written.length} more are generated or hold the app's words: make them again with their generators, never by joining the two texts.\n`,
    `## Edits in the areas this fork changed\n\n${areas.length > 0 ? areas.join("\n") : "None.\n"}`,
  ].join("\n");
}

type Options = {
  root: string;
  upstream: string;
  onto: string | null;
  report: string | null;
  open: boolean;
  now: Date;
  say: (line: string) => void;
};

export type Outcome = {
  result: "current" | "offered" | "merged" | "conflicts";
  branch: string | null;
  report: string;
};

/** No hook of the merged tree, remembered resolution or prompt has a part in what git does here. */
const GIT_SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "rerere.enabled=false"];
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...GIT_SAFE, ...args], {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    maxBuffer: 1 << 29,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function tryGit(cwd: string, args: readonly string[]) {
  return spawnSync("git", [...GIT_SAFE, ...args], {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    maxBuffer: 1 << 29,
  });
}

/** `owner/name` of a GitHub address, or null for anything else. */
export function githubRepository(url: string): string | null {
  const match = /github\.com[:/]+([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return match ? (match[1] as string).toLowerCase() : null;
}

const CONFLICTS: Readonly<Record<string, string>> = {
  UU: "both changed it",
  AA: "both added it",
  DD: "both removed it",
  UD: "the fork changed it, the original removed it",
  DU: "the fork removed it, the original changed it",
  AU: "the fork added it under a name the original moved",
  UA: "the original added it under a name the fork moved",
};

const zeros = (text: string) => text.split("\0").filter(Boolean);

export function takeUpdate(options: Options): Outcome {
  const { root, say } = options;
  if (git(root, ["status", "--porcelain"]).trim())
    throw new Refused(
      "This working copy has uncommitted work. Commit it, or run this from a clean clone; nothing was changed.",
    );
  if (options.open && options.onto)
    throw new Refused("--onto only reports. A pull request always starts from the fork's main.");
  const origin = git(root, ["remote", "get-url", "origin"]).trim();
  const originRepository = githubRepository(origin);
  if (origin === options.upstream || (originRepository && originRepository === githubRepository(options.upstream)))
    throw new Refused("origin is the original project. Run this in the fork.");

  if (!options.onto) git(root, ["fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"]);
  const base = git(root, [
    "rev-parse",
    "--verify",
    `${options.onto ?? "refs/remotes/origin/main"}^{commit}`,
  ]).trim();
  const named = /^ref: (refs\/heads\/\S+)\tHEAD$/m.exec(
    git(root, ["ls-remote", "--symref", options.upstream, "HEAD"]),
  );
  if (!named) throw new Refused("The original did not name its default branch.");
  git(root, ["fetch", "--no-tags", options.upstream, `+${named[1]}:refs/upstream-update/original`]);
  const original = git(root, ["rev-parse", "refs/upstream-update/original"]).trim();
  const short = original.slice(0, 9);

  if (tryGit(root, ["merge-base", "--is-ancestor", original, base]).status === 0) {
    const report = `The fork already has everything the original has, to ${code(short)}.\n`;
    return { result: "current", branch: null, report };
  }
  const met = tryGit(root, ["merge-base", base, original]).stdout.trim();
  if (!met)
    throw new Refused("The two histories do not meet here. Fetch the whole history first (git fetch --unshallow).");
  if (options.open) {
    const earlier = git(root, ["ls-remote", "--heads", "origin", `refs/heads/${BRANCH_PREFIX}*`]);
    if (earlier.split("\n").some((line) => line.includes(`-${short}`)))
      return {
        result: "offered",
        branch: null,
        report: `A branch for the original's ${code(short)} is already on the fork, so no second one was made.\n`,
      };
  }

  const day = options.now.toISOString().slice(0, 10);
  let branch = `${BRANCH_PREFIX}${day}-${short}`;
  for (let again = 2; ; again += 1) {
    if (tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).status !== 0) break;
    branch = `${BRANCH_PREFIX}${day}-${short}-${again}`;
  }

  const changed = (to: string) =>
    zeros(git(root, ["diff", "--name-only", "--no-renames", "-z", met, to]));
  const commits = { met, fork: base, original };
  const sides: Sides = {
    read: (side, path) => {
      const shown = tryGit(root, ["show", `${commits[side]}:${path}`]);
      return shown.status === 0 ? shown.stdout : null;
    },
    forkChanged: changed(base),
    originalChanged: changed(original),
    added: (side) =>
      git(root, ["diff", "--no-ext-diff", "--no-textconv", "-U0", met, commits[side], "--", "src"])
        .split("\n")
        .filter((line) => line.startsWith("+"))
        .join("\n"),
  };
  const count = git(root, ["rev-list", "--count", `${base}..${original}`]).trim();

  const folder = mkdtempSync(join(tmpdir(), "infinitary-upstream-update-"));
  const tree = join(folder, "tree");
  let kept = false;
  try {
    say(`Merging ${count} commits of the original's into ${branch}...`);
    git(root, ["worktree", "add", "--quiet", "-b", branch, tree, base]);
    const merged = tryGit(tree, ["merge", "--no-ff", "--no-commit", "--no-verify", original]);
    const conflicts = zeros(git(tree, ["status", "--porcelain", "-z", "--no-renames"])).flatMap(
      (line) => {
        const why = CONFLICTS[line.slice(0, 2)];
        return why ? [`${code(line.slice(3))}: ${why}`] : [];
      },
    );
    if (merged.status !== 0 && conflicts.length === 0)
      throw new Error(`git could not merge: ${(merged.stderr || merged.stdout).trim()}`);
    const forkChanged = new Set(sides.forkChanged);
    const alone = sides.originalChanged.filter((path) => !forkChanged.has(path)).length;
    const report = [
      `# Update from the original, ${day}\n`,
      `${count} commits, to the original's ${code(short)}. The two last met at ${code(met.slice(0, 9))}.\n`,
      conflicts.length > 0
        ? `**${conflicts.length === 1 ? "1 file conflicts" : `${conflicts.length} files conflict`}, so nothing was merged, pushed or kept. ${code("docs/upstream-updates.md")} says how to take this update by hand.**\n`
        : "**Everything merged with no conflict. That is git's word on the text, not proof that the two sides work together: no install, check or test has run on it.**\n",
      `## Conflicts (${conflicts.length})\n\n${list(conflicts, "None.", conflicts.length)}`,
      `## Merged cleanly\n\n${alone} files only the original changed, and ${sides.originalChanged.length - alone - conflicts.length} that both sides changed and git joined.\n`,
      changeReport(sides),
    ].join("\n");
    if (conflicts.length > 0) {
      git(tree, ["merge", "--abort"]);
      return { result: "conflicts", branch: null, report };
    }
    git(tree, ["commit", "--quiet", "--no-verify", "-m", `chore(upstream): take the original's changes to ${short}`]);
    kept = true;
    return { result: "merged", branch, report };
  } finally {
    tryGit(root, ["worktree", "remove", "--force", tree]);
    rmSync(folder, { recursive: true, force: true });
    if (!kept) tryGit(root, ["branch", "--quiet", "-D", branch]);
  }
}

/** Pushes the branch and opens its pull request on the fork; never main, never the original. */
export function offerUpdate(root: string, branch: string, report: string): string {
  if (!branch.startsWith(BRANCH_PREFIX)) throw new Refused(`${branch} is not an update's branch.`);
  const repository = githubRepository(git(root, ["remote", "get-url", "origin"]));
  if (!repository) throw new Refused("origin is not a GitHub repository, so no pull request can open.");
  if (repository === githubRepository(UPSTREAM_URL))
    throw new Refused("origin is the original project. Nothing is pushed there.");
  const pushed = tryGit(root, ["push", "origin", `refs/heads/${branch}:refs/heads/${branch}`]);
  if (pushed.status !== 0) {
    const why = pushed.stderr.trim();
    throw new Refused(
      /workflow/i.test(why)
        ? `GitHub refused the push, because the update changes workflow files and this sign-in may not. docs/upstream-updates.md, "Signing in to GitHub", says what it needs.\n${why}`
        : `The push was refused.\n${why}`,
    );
  }
  const body =
    report.length > BODY_MAX
      ? `${report.slice(0, BODY_MAX)}\n\nThe report is longer than a pull request holds; run the script for the rest.\n`
      : report;
  const opened = spawnSync(
    "gh",
    ["api", `repos/${repository}/pulls`, "--method", "POST", "--input", "-", "--jq", ".html_url"],
    {
      cwd: root,
      encoding: "utf8",
      input: JSON.stringify({
        title: `chore(upstream): take the original's changes to ${branch.slice(BRANCH_PREFIX.length)}`,
        head: branch,
        base: "main",
        body,
      }),
    },
  );
  if (opened.error || opened.status !== 0)
    throw new Refused(
      `The branch ${branch} is pushed, but its pull request did not open. Open it by hand, or see docs/upstream-updates.md, "Signing in to GitHub".\n${(opened.error?.message ?? opened.stderr).trim()}`,
    );
  return opened.stdout.trim();
}

export function parseArguments(args: readonly string[]) {
  const options = { upstream: UPSTREAM_URL, onto: null, report: null, open: false } as {
    upstream: string;
    onto: string | null;
    report: string | null;
    open: boolean;
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--open-pull-request") {
      options.open = true;
      continue;
    }
    const value = args[index + 1];
    if ((flag !== "--upstream" && flag !== "--onto" && flag !== "--report") || !value || value.startsWith("-"))
      throw new Refused(
        `Unknown or incomplete: ${flag}. Usage: node scripts/upstream-update.ts [--report <file>] [--open-pull-request] [--upstream <url>] [--onto <ref>]`,
      );
    options[flag.slice(2) as "upstream" | "onto" | "report"] = value;
    index += 1;
  }
  return options;
}

function main(): number {
  const say = (line: string) => console.error(line);
  try {
    const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
    const options = parseArguments(process.argv.slice(2));
    const outcome = takeUpdate({ ...options, root, now: new Date(), say });
    if (options.report) writeFileSync(options.report, outcome.report);
    else console.log(outcome.report);
    if (outcome.result === "conflicts") {
      say("The update conflicts with the fork. Nothing was pushed or kept.");
      return 3;
    }
    if (outcome.branch && options.open)
      say(`Opened ${offerUpdate(root, outcome.branch, outcome.report)}`);
    else if (outcome.branch) say(`The merge is on the local branch ${outcome.branch}. Nothing was pushed.`);
    return 0;
  } catch (error) {
    say(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main();
