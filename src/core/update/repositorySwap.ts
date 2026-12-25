import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { readBuildRecord } from "./repositoryBuild";

/**
 * How an app built on this computer replaces the one that built it
 * (docs/alpha.md, "Updates built on this Mac"). The old app writes
 * `update.json` in the managed folder, starts `SWAP_SCRIPT` on its own and
 * quits. The script renames the old app aside, the new one into its place and opens
 * it; the new app claims the update once its main process runs. When it has
 * not in time, the script claims it instead, puts the old app back, opens
 * that and leaves `outcome.json` for it to say. Making the `claim` folder is
 * atomic, so exactly one of them has it.
 */

const REQUEST_FILE = "update.json";
const OUTCOME_FILE = "outcome.json";
const CLAIM_FOLDER = "claim";

const commitSchema = z.string().regex(/^[a-f0-9]{40}$/);
const requestSchema = z.object({ from: commitSchema, to: commitSchema });
export type SwapRequest = z.infer<typeof requestSchema>;

const outcomeSchema = requestSchema.extend({
  /** `quit`: the old app did not close. `move`: it could not be replaced. `start`: the new one did not start. */
  stopped: z.enum(["quit", "move", "start"]),
});
export type SwapOutcome = z.infer<typeof outcomeSchema>;

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** Clears what the last swap left and asks for this one. */
export async function writeSwapRequest(dir: string, request: SwapRequest): Promise<void> {
  await clearSwap(dir);
  const part = join(dir, `.${REQUEST_FILE}`);
  await writeFile(part, JSON.stringify(request), { mode: 0o600 });
  await rename(part, join(dir, REQUEST_FILE));
}

export async function clearSwap(dir: string): Promise<void> {
  for (const name of [REQUEST_FILE, OUTCOME_FILE, CLAIM_FOLDER])
    await rm(join(dir, name), { recursive: true, force: true });
}

/**
 * Said by an app as its main process starts: when it is the new app a swap
 * waits for, the swap worked. An app the script gave up on finds the claim
 * taken and is closed by it.
 */
export async function claimSwap(dir: string, resourcesDir: string): Promise<void> {
  const request = requestSchema.safeParse(await readJson(join(dir, REQUEST_FILE)));
  if (!request.success || readBuildRecord(resourcesDir)?.commit !== request.data.to) return;
  try {
    await mkdir(join(dir, CLAIM_FOLDER));
  } catch {
    // Claimed already.
  }
}

/** How the last swap ended for the app of `commit`, when it was kept. */
export async function readSwapOutcome(dir: string, commit: string): Promise<SwapOutcome | null> {
  const parsed = outcomeSchema.safeParse(await readJson(join(dir, OUTCOME_FILE)));
  return parsed.success && parsed.data.from === commit ? parsed.data : null;
}

/** The limits the script waits, in seconds. */
export const SWAP_LIMITS = { quit: 300, start: 120 };

/**
 * Run by `/bin/sh` with: the app's pid, the installed app, the new app, the
 * managed folder, the two commits, the program that opens an app and the two
 * limits. Each app is put beside the installed one first, so taking its
 * place is a rename on one disk that happens whole or not at all. The old
 * app then stays in the managed folder's `previous`, with no `.app` ending
 * so macOS lists no second Infinitary, until the next update replaces it.
 */
export const SWAP_SCRIPT = `#!/bin/sh
pid=$1 app=$2 new=$3 dir=$4 from=$5 to=$6 opener=$7 quit_limit=$8 start_limit=$9
beside=$(dirname "$app")
next="$beside/.infinitary-next"
kept="$beside/.infinitary-kept"

say() { echo "[swap] $*"; }
stopped() {
  say "stopped: $1"
  printf '{"from":"%s","to":"%s","stopped":"%s"}' "$from" "$to" "$1" > "$dir/.outcome.json"
  mv -f "$dir/.outcome.json" "$dir/outcome.json"
  rm -f "$dir/update.json"
}
open_app() {
  tries=0
  while [ "$tries" -lt 5 ]; do
    "$opener" "$app" && return 0
    tries=$((tries + 1))
    sleep 1
  done
  return 1
}

waited=0
while kill -0 "$pid" 2>/dev/null; do
  if [ "$waited" -ge "$quit_limit" ]; then
    stopped quit
    exit 1
  fi
  sleep 1
  waited=$((waited + 1))
done

say "putting the new app beside the installed one"
if [ -e "$kept" ] && [ ! -e "$app" ]; then mv "$kept" "$app"; fi
rm -rf "$next" "$kept"
if ! mv "$new" "$next" || ! mv "$app" "$kept"; then
  rm -rf "$next"
  stopped move
  open_app
  exit 1
fi
if ! mv "$next" "$app"; then
  mv "$kept" "$app"
  rm -rf "$next"
  stopped move
  open_app
  exit 1
fi

say "opening the new app"
open_app
waited=0
while [ ! -d "$dir/claim" ] && [ "$waited" -lt "$start_limit" ]; do
  sleep 1
  waited=$((waited + 1))
done
if mkdir "$dir/claim" 2>/dev/null; then
  say "the new app did not start in $start_limit seconds, putting the old one back"
  # Every program of the app runs from inside it, and nothing else does.
  pkill -TERM -f "$app/Contents/" 2>/dev/null
  sleep 2
  pkill -KILL -f "$app/Contents/" 2>/dev/null
  mv "$app" "$next" && mv "$kept" "$app"
  rm -rf "$next"
  stopped start
  open_app
  exit 1
fi
rm -f "$dir/update.json"
say "the new app started"
rm -rf "$dir/previous"
mv "$kept" "$dir/previous"
`;
