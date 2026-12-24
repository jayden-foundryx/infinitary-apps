/**
 * What the crew is told about deploys (docs/deploys.md, "What the crewmate
 * hears"): refusals, waits and wakes, in English as every served text is. What
 * the captain reads comes from the catalog (`deployCards.ts`).
 */
import type { DeployOutcome } from "@shared/deploys";
import { softHoldWords } from "@shared/holds";
import { runSteps, shortVersion } from "./deployCards";
import type { DeployRun } from "./deployStore";
import { SshFailure } from "./ssh";

// i18n-exempt: served to the crew in English
export const SAID = {
  invalidRecipe: (why: string) => `The recipe is not valid: ${why}.`,
  operationOnly: "Only an operation task deploys. Ask the first mate to file this deploy as one.",
  alreadyOpen:
    "This task already has a deploy open. End it with deploy-end, or read deploy-status.",
  openedMeanwhile: "This task already has a deploy open.",
  noRecipe: (server: string) =>
    `No approved recipe for "${server}". Propose one with deploy-recipe and wait for the captain's answer.`,
  fullVersion:
    "Name the version as a full commit id, as git rev-parse prints it. A branch, a tag or a short id can change what it means.",
  unknownVersion:
    "That version is not a commit in this task's copy of the project. Fetch it first.",
  noRollback: "This recipe has no rollback commands.",
  nothingRecorded: "Infinitary recorded no deploy here, so it does not know what to roll back.",
  liveAlready: "That version is the one live now.",
  noneOpenYet: "This task has no deploy open. Start one with deploy-start.",
  noneOpen: "This task has no deploy open.",
  noDeploy: "This task has no deploy.",
  stillRunning: (step: string) => `The ${step} step is still running. Read it with deploy-output.`,
  noStep: (step: string, has: string) => `This deploy has no ${step} step. It has: ${has}.`,
  ranOnce: (step: string) =>
    `The ${step} step ran once already, and once is all this deploy covers. End it, then start another.`,
  rollbackNotCovered:
    "The captain's click did not cover a rollback. End this deploy, then ask for one with deploy-start --rollback: it has its own card.",
  recipeChanged:
    "The recipe changed since this deploy started, so the deploy ended. Start it again.",
  hostKeyChanged:
    "The server's trusted host key changed since this deploy started, so the deploy ended. Start it again.",
  notConfirmed:
    "The captain has not confirmed this exact deploy, so the deploy ended. Start it again to ask.",
  before: (needed: string, step: string) => `Run ${needed} first; it must pass before ${step}.`,
  nothingYet: (acted: string, step: string) =>
    `Run ${acted} first; there is nothing to ${step} yet.`,
  nothingDeployed: "Nothing was deployed, so there is nothing to roll back.",
  nothingFailed: "No step failed, so there is nothing to roll back in this deploy.",
  couldNotRun: "The app could not run it. What went wrong is in the output.",
  exited: (code: number) => `A command ended with exit code ${code}.`,
  stopped: "The deploy was stopped.",
  noServer: "The recipe names no server to connect to.",
  cut: "A command was cut off before it ended, so what it changed is unknown and it may still be running on the server. Look before you go on.",
  noSecrets: (state: string) =>
    `Secrets did not give this deploy its secrets (${state}), so nothing ran. The captain decides that on the Secrets card.`,
  noKey: "The deploy has no key to connect with.",
  noSignIn: (why: string) => `The app could not sign in to the server: ${why}.`,
  unknownSecrets: (refs: string) =>
    `Secrets holds nothing named ${refs}. List what the captain added, or ask for it with the ask command.`,
  taskClosed: "This task is closed.",
  homeOnly: "Deploys run only for a task with a project, on the first mate's own computer.",
  ended: "The deploy ended.",
  proven: (run: DeployRun, outcome: DeployOutcome | undefined) =>
    outcome === "live"
      ? ` ${shortVersion(run.version)} is live, and the deploy ended.`
      : outcome === "rolled-back"
        ? ` ${shortVersion(run.previous ?? "")} is live again, and the deploy ended.`
        : "",
};

/** Why a server was not reached, never in a server's words. */
export function unreached(error: unknown): string {
  // i18n-exempt: served to the crew in English
  return error instanceof SshFailure ? error.message : "the app could not reach it";
}

// i18n-exempt: served to the crew in English
export const WAITS: Record<DeployRun["state"], string> = {
  queued:
    "Another deploy to this server is open, and one runs at a time. This one goes on by itself after it.",
  preparing: "The app is still reading the server's host key. You hear when it is ready.",
  "host-key":
    "The deploy waits for the captain to trust the server's host key, on a card only they can press.",
  confirm: `The deploy waits for the captain's click on its card. ${softHoldWords("production-deploy", "crewmate")}`,
  ready: "The deploy is ready.",
  ended: "The deploy ended.",
};

// i18n-exempt: served to the crew in English
export const READY = (run: DeployRun, confirmed: boolean) =>
  `[fm-op] ${confirmed ? "The captain confirmed this deploy" : "Your deploy is ready"}: ${shortVersion(run.version)} to ${run.server}. Run its steps in order with deploy-run: ${taken(run).join(", ")}.`;
// i18n-exempt: served to the crew in English
export const DECLINED = (run: DeployRun, kind: "recipe" | "host-key" | "confirm") =>
  `[fm-op] The captain ${kind === "host-key" ? `did not trust ${run.server}'s host key` : `did not confirm the deploy to ${run.server}`}, so it ended and nothing ran. Do not start it again unless the captain asks.`;
// i18n-exempt: served to the crew in English
export const INTERRUPTED = (run: DeployRun) =>
  `[fm-op] Infinitary restarted while your deploy to ${run.server} was open, so it ended${touched(run) ? " and what is live there is not proven" : " before it changed anything"}. Look at the server through a new deploy's check step; a new deploy asks again.`;

export const taken = (run: DeployRun) =>
  runSteps(run).filter((step) => run.recipe.steps[step].length > 0);

export const touched = (run: DeployRun) =>
  run.steps.deploy !== undefined || run.steps.rollback !== undefined;
