import type { Card, CardAction } from "@shared/cards";
import {
  DEPLOY_STEPS,
  type DeployOutcome,
  type DeployRecipe,
  type DeployStep,
  deployCommandText,
  recipeSecrets,
} from "@shared/deploys";
import { formatDateTime, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { escapeCardText as text } from "../orchestrator/cardText";
import type { DeployRun } from "./deployStore";

export type DeployCard = Omit<Card, "author" | "priority" | "status" | "createdAt">;

export const recipeCardId = (repoId: string, server: string) =>
  `card-deploy-recipe-${repoId}-${server}`;
export const runCardId = (run: string) => `card-deploy-${run}`;

export const shortVersion = (version: string) => version.slice(0, 10);

/** What a version brings, read from the project by git. */
export type DeployChanges =
  | { known: false }
  | {
      known: true;
      added: number;
      removed: number;
      subjects: { version: string; subject: string }[];
    };

const STEP_WORDS: Record<DeployStep, () => string> = {
  check: m.deployStepCheck,
  build: m.deployStepBuild,
  deploy: m.deployStepDeploy,
  watch: m.deployStepWatch,
  verify: m.deployStepVerify,
  rollback: m.deployStepRollback,
};

const OUTCOME_WORDS: Record<DeployOutcome, () => string> = {
  live: m.deployOutcomeLive,
  "rolled-back": m.deployOutcomeRolledBack,
  failed: m.deployOutcomeFailed,
  cancelled: m.deployOutcomeCancelled,
  interrupted: m.deployOutcomeInterrupted,
};

const row = (label: string, value: string) => `<dt>${text(label)}</dt><dd>${value}</dd>`;
const code = (value: string) => `<code dir="ltr">${text(value)}</code>`;

const STYLE = `<style>
  .deploy { max-width:44rem; color:var(--fg-2); }
  .deploy :is(p, dl, ul, section) { max-width:none; }
  .deploy h3 { margin:var(--space-4) 0 var(--space-2); font-size:var(--text-sm); font-weight:600; color:var(--fg-1); }
  .deploy dl { display:grid; grid-template-columns:max-content minmax(0, 1fr); gap:var(--space-1) var(--space-4); margin:0; }
  .deploy dt { color:var(--fg-3); }
  .deploy dd { margin:0; color:var(--fg-1); overflow-wrap:anywhere; }
  .deploy ul { list-style:none; margin:0; padding:0; }
  .deploy li { margin:0 0 var(--space-1); overflow-wrap:anywhere; }
  .deploy code { overflow-wrap:anywhere; white-space:pre-wrap; }
  .deploy-where { color:var(--fg-3); }
  .deploy-note { margin:var(--space-3) 0 0; color:var(--fg-3); }
  .deploy-alert { margin:0 0 var(--space-3); padding:var(--space-3) var(--space-4); background:var(--warn-dim); border-radius:var(--radius-m); color:var(--fg-1); }
</style>`;

function body(parts: string[]): string {
  // i18n-exempt: markup around the catalog's words
  return `${STYLE}<div class="deploy">${parts.join("")}</div>`;
}

const paragraph = (words: string, kind = "") =>
  `<p${kind ? ` class="${kind}"` : ""}>${text(words)}</p>`;

/** Every command of every step, as it runs, in the order the steps run. */
function commandList(
  recipe: DeployRecipe,
  steps: readonly DeployStep[],
  shown: (run: string, step: DeployStep) => string,
): string {
  return steps
    .filter((step) => recipe.steps[step].length > 0)
    .map(
      (step) =>
        `<h3>${text(STEP_WORDS[step]())}</h3><ul>${recipe.steps[step]
          .map(
            ({ on, run }) =>
              `<li><span class="deploy-where">${text(on === "server" ? m.deployThere() : m.deployHere())}</span> ${code(shown(run, step))}</li>`,
          )
          .join("")}</ul>`,
    )
    .join("");
}

function connectionOf(recipe: DeployRecipe): string {
  const { ssh } = recipe;
  return ssh ? code(`${ssh.user}@${ssh.host}:${ssh.port}`) : text(m.deployNoConnection());
}

function secretsOf(recipe: DeployRecipe): string {
  const named = recipeSecrets(recipe);
  return named.length > 0 ? named.map(code).join(", ") : text(m.deployNoSecrets());
}

const press = (id: string, action: Omit<CardAction, "id" | "effect">): CardAction => ({
  id,
  ...action,
  effect: { kind: "host", op: "secrets-decision", arg: id },
});

const actions = (yes: string, no: string, yesWords: string, noWords: string): CardAction[] => [
  press(no, { label: noWords, variant: "ghost", declines: true }),
  press(yes, { label: yesWords, variant: "primary" }),
];

export function recipeCard(input: {
  repoId: string;
  project: string;
  taskId: string;
  taskTitle: string;
  recipe: DeployRecipe;
  approved: DeployRecipe | undefined;
  /** Not marked production, yet each deploy waits for the captain (`Deploys.asks`). */
  asksAnyway: boolean;
  yes: string;
  no: string;
}): DeployCard {
  const { recipe, approved } = input;
  const kind = recipe.production
    ? m.deployProduction()
    : input.asksAnyway
      ? m.deploySharesProduction()
      : m.deployNotProduction();
  const facts = (one: DeployRecipe, production: string) =>
    `<dl>${row(m.deployServer(), code(one.server))}${row(m.deployKind(), text(production))}${row(m.deployConnection(), connectionOf(one))}${row(m.deploySecrets(), secretsOf(one))}${row(m.deployTimeLimit(), text(m.deployMinutes({ minutes: formatNumber(one.minutes) })))}</dl>${commandList(one, DEPLOY_STEPS, (run) => run)}`;
  return {
    id: recipeCardId(input.repoId, recipe.server),
    title: m.deployRecipeTitle({ project: input.project, server: recipe.server }),
    body: body([
      ...(approved?.production && !recipe.production
        ? [paragraph(m.deployStopsBeingProduction(), "deploy-alert")]
        : []),
      paragraph(m.deployRecipeIntro()),
      facts(recipe, kind),
      ...(recipe.automaticRollback ? [paragraph(m.deployAutomaticRollback(), "deploy-note")] : []),
      ...(approved
        ? [
            `<details><summary>${text(m.deployApprovedNow())}</summary>${facts(approved, approved.production ? m.deployProduction() : m.deployNotProduction())}</details>`,
          ]
        : []),
      paragraph(m.deployPressHere(), "deploy-note"),
    ]),
    meta: input.taskTitle,
    answeredBy: "crewmate",
    taskId: input.taskId,
    actions: actions(input.yes, input.no, m.deployApprove(), m.deployDoNotApprove()),
  };
}

export function hostKeyCard(input: {
  run: DeployRun;
  taskTitle: string;
  offered: string;
  trusted: string | undefined;
  yes: string;
  no: string;
}): DeployCard {
  const { run, trusted } = input;
  const ssh = run.recipe.ssh;
  return {
    id: runCardId(run.id),
    title: trusted
      ? m.deployHostKeyChangedTitle({ server: run.server })
      : m.deployHostKeyNewTitle({ server: run.server }),
    body: body([
      paragraph(
        trusted ? m.deployHostKeyChanged() : m.deployHostKeyNew(),
        trusted ? "deploy-alert" : "",
      ),
      `<dl>${row(m.deployConnection(), code(`${ssh?.host ?? ""}:${ssh?.port ?? ""}`))}${trusted ? row(m.deployHostKeyTrusted(), code(trusted)) : ""}${row(m.deployHostKeyNow(), code(input.offered))}</dl>`,
      paragraph(m.deployPressHere(), "deploy-note"),
    ]),
    meta: input.taskTitle,
    answeredBy: "crewmate",
    taskId: run.taskId,
    actions: actions(input.yes, input.no, m.deployTrust(), m.deployDoNotTrust()),
  };
}

function changesPart(changes: DeployChanges, previous: string | null): string {
  if (!previous) return paragraph(m.deployLiveUnknown());
  if (!changes.known) return paragraph(m.deployChangesUnknown());
  if (changes.added === 0 && changes.removed === 0) return paragraph(m.deployChangesNone());
  const more = changes.added - changes.subjects.length;
  return [
    changes.subjects.length > 0
      ? `<ul>${changes.subjects.map(({ version, subject }) => `<li>${code(shortVersion(version))} <span dir="auto">${text(subject)}</span></li>`).join("")}</ul>`
      : "",
    more > 0 ? paragraph(m.deployChangesMore({ count: formatNumber(more) })) : "",
    changes.removed > 0
      ? paragraph(m.deployChangesRemoved({ count: formatNumber(changes.removed) }), "deploy-alert")
      : "",
  ].join("");
}

/** The commands of a run with its versions filled in, exactly as each step runs them. */
export function renderedCommands(run: DeployRun): { step: DeployStep; on: string; run: string }[] {
  return runSteps(run).flatMap((step) =>
    run.recipe.steps[step].map((command) => ({
      step,
      on: command.on,
      run: commandText(run, step, command.run),
    })),
  );
}

/** Which steps a run may take: a rollback builds and deploys nothing. */
export function runSteps(run: Pick<DeployRun, "kind" | "previous">): DeployStep[] {
  if (run.kind === "rollback") return ["rollback", "watch", "verify"];
  return DEPLOY_STEPS.filter((step) => step !== "rollback" || run.previous !== null);
}

/**
 * One command as it runs. In a rollback command `{version}` is the version
 * rolled back from and `{previous}` the one gone back to; once a rollback
 * ran, the steps after it look at the version gone back to.
 */
export function commandText(run: DeployRun, step: DeployStep, command: string): string {
  const previous = run.previous ?? undefined;
  if (step === "rollback")
    return run.kind === "rollback"
      ? deployCommandText(command, run.previous ?? "", run.version)
      : deployCommandText(command, run.version, previous);
  const back = run.kind === "deploy" && run.steps.rollback && previous;
  return deployCommandText(command, back ? previous : run.version);
}

export function confirmCard(input: {
  run: DeployRun;
  project: string;
  taskTitle: string;
  changes: DeployChanges;
  live: { version: string; unproven?: string } | undefined;
  history: DeployRun[];
  yes: string;
  no: string;
}): DeployCard {
  const { run, live } = input;
  const names = { project: input.project, version: shortVersion(run.version), server: run.server };
  const rollsBack = run.kind === "rollback";
  const canRollBack = run.recipe.steps.rollback.length > 0 && run.previous;
  const rollback = rollsBack
    ? undefined
    : !canRollBack
      ? m.deployRollbackNone()
      : run.recipe.automaticRollback
        ? m.deployRollbackAllowed({ version: shortVersion(run.previous ?? "") })
        : m.deployRollbackAsks();
  return {
    id: runCardId(run.id),
    title: rollsBack ? m.deployRollbackTitle(names) : m.deployConfirmTitle(names),
    body: body([
      `<dl>${row(m.deployProject(), text(input.project))}${row(m.deployVersion(), code(run.version))}${row(m.deployServer(), code(run.server))}${row(m.deployConnection(), connectionOf(run.recipe))}${run.hostKey ? row(m.deployHostKeyTrusted(), code(run.hostKey)) : ""}${row(m.deployLiveNow(), live ? `${code(live.version)}${live.unproven ? ` ${text(m.deployLiveUnproven({ version: shortVersion(live.unproven) }))}` : ""}` : text(m.deployLiveUnknown()))}${row(m.deploySecrets(), secretsOf(run.recipe))}</dl>`,
      `<h3>${text(m.deployChanges())}</h3>${changesPart(input.changes, run.previous)}`,
      commandList(run.recipe, runSteps(run), (command, step) => commandText(run, step, command)),
      ...(rollback ? [paragraph(rollback, "deploy-note")] : []),
      ...(input.history.length > 0
        ? [
            `<h3>${text(m.deployEarlier())}</h3><ul>${input.history.map((one) => `<li>${code(shortVersion(one.version))} ${text(one.outcome ? OUTCOME_WORDS[one.outcome]() : "")} <span class="deploy-where">${text(formatDateTime(one.createdAt))}</span></li>`).join("")}</ul>`,
          ]
        : []),
      paragraph(m.deployOnce(), "deploy-note"),
      paragraph(m.deployPressHere(), "deploy-note"),
    ]),
    meta: input.taskTitle,
    answeredBy: "crewmate",
    taskId: run.taskId,
    actions: actions(
      input.yes,
      input.no,
      rollsBack ? m.deployRollbackButton() : m.deployConfirmButton(),
      m.deployDoNotDeploy(),
    ),
  };
}
