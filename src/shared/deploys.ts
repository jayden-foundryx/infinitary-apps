import { z } from "zod";

/**
 * A deploy's shapes (docs/deploys.md): the recipe a crewmate drafts and the
 * captain approves, and the record of each deploy. A recipe names secrets by
 * reference and never holds a value.
 */

/** What a deploy card's one-use pass starts with (`secrets-decision`), so no other card's handler takes it. */
export const DEPLOY_PASS = "deploy:";

/** Six steps whatever the method: SSH, CI, compose or the project's own scripts. */
export const DEPLOY_STEPS = ["check", "build", "deploy", "watch", "verify", "rollback"] as const;
export type DeployStep = (typeof DEPLOY_STEPS)[number];
export const deployStepSchema = z.enum(DEPLOY_STEPS);

/**
 * One line of printable text. A control, bidirectional or invisible
 * character could make a card read as something other than what runs.
 */
// i18n-exempt: a refusal served to the crew in English
const line = (longest: number) =>
  z
    .string()
    .min(1)
    .max(longest)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u, "must be one line of visible text");

const reference = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);

/** What a command may ask the app to fill in: only full commit ids ever go in. */
const PLACEHOLDER = /\{(version|previous)\}/g;

const deployCommandSchema = z.strictObject({
  /** `server` goes through the app's SSH connection; `here` runs in the deploy's own copy of the version. */
  on: z.enum(["server", "here"]),
  run: line(2_000),
});
export type DeployCommandLine = z.infer<typeof deployCommandSchema>;

/** Variables that decide which program runs or how it loads, which no secret goes in. */
const steersPrograms = (name: string) =>
  /^(?:PATH|HOME|SHELL|IFS|ENV|BASH_ENV|NODE_OPTIONS|PYTHON[A-Z]*|LD_.*|DYLD_.*|GIT_.*|INFINITARY_.*)$/.test(
    name,
  );

const commands = z.array(deployCommandSchema).max(20);

// i18n-exempt: refusals served to the crew in English
export const deployRecipeSchema = z
  .strictObject({
    /** The server's short name, which is also the recipe's own within its project. */
    server: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    production: z.boolean(),
    /** Absent when every command runs here, such as one that starts a CI run. */
    ssh: z
      .strictObject({
        host: z
          .string()
          .regex(/^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|[0-9A-Fa-f:]{2,39})$/),
        port: z.number().int().min(1).max(65_535).default(22),
        user: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/),
        /** The private key, by its reference in Secrets. */
        key: reference,
        /** Its passphrase, by its reference in Secrets. */
        passphrase: reference.optional(),
      })
      .optional(),
    /**
     * Every other secret the deploy needs: the environment variable a `here`
     * command reads it in, and its reference in Secrets, never a value.
     */
    secrets: z
      .record(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/), reference)
      .refine((named) => Object.keys(named).length <= 20, "at most 20 secrets")
      .refine(
        (named) => !Object.keys(named).some(steersPrograms),
        "that variable is not a secret's",
      )
      .default({}),
    /** How long one command may run. */
    minutes: z.number().int().min(1).max(120).default(30),
    /** The click that allows a deploy also allows its rollback when the deploy fails. */
    automaticRollback: z.boolean().default(false),
    steps: z.strictObject({
      check: commands.default([]),
      build: commands.default([]),
      deploy: commands.min(1),
      watch: commands.default([]),
      verify: commands.min(1),
      rollback: commands.default([]),
    }),
  })
  .superRefine((recipe, context) => {
    const every = Object.values(recipe.steps).flat();
    // i18n-exempt: served to the crew in English
    if (!recipe.ssh && every.some((command) => command.on === "server"))
      context.addIssue({ code: "custom", path: ["ssh"], message: "a server command needs ssh" });
    // i18n-exempt: served to the crew in English
    if (recipe.automaticRollback && recipe.steps.rollback.length === 0)
      context.addIssue({
        code: "custom",
        path: ["automaticRollback"],
        message: "an automatic rollback needs rollback commands",
      });
    // The version before this one is known only to a rollback. i18n-exempt: served to the crew in English
    for (const step of DEPLOY_STEPS)
      if (step !== "rollback" && recipe.steps[step].some(({ run }) => run.includes("{previous}")))
        context.addIssue({
          code: "custom",
          path: ["steps", step],
          message: "{previous} is filled in only for rollback commands",
        });
  });
export type DeployRecipe = z.infer<typeof deployRecipeSchema>;

/** Every reference to Secrets a recipe names. */
export function recipeSecrets(recipe: DeployRecipe): string[] {
  const { ssh, secrets } = recipe;
  return [
    ...new Set([
      ...(ssh ? [ssh.key, ...(ssh.passphrase ? [ssh.passphrase] : [])] : []),
      ...Object.values(secrets),
    ]),
  ];
}

/** A full commit id, the only version a deploy names. */
export const DEPLOY_VERSION = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * A command with its versions filled in. Both are full commit ids, so
 * nothing a repository names, such as a branch or a tag, reaches a shell.
 */
export function deployCommandText(run: string, version: string, previous?: string): string {
  return run.replace(PLACEHOLDER, (_, name: "version" | "previous") => {
    const value = name === "version" ? version : previous;
    if (!value || !DEPLOY_VERSION.test(value)) throw new Error("A deploy names a full commit id.");
    return value;
  });
}

/**
 * Where a deploy stands. `queued` waits for the server's current deploy,
 * `preparing` reads the server's host key, `host-key` and `confirm` wait for
 * the captain's click, `ready` may run its steps, and `ended` is its record.
 */
export const DEPLOY_STATES = [
  "queued",
  "preparing",
  "host-key",
  "confirm",
  "ready",
  "ended",
] as const;
export type DeployState = (typeof DEPLOY_STATES)[number];

/**
 * How a deploy ended, worked out from its steps' own exit codes and never
 * from what an agent says. `interrupted`: the app stopped while it ran.
 */
export const DEPLOY_OUTCOMES = [
  "live",
  "rolled-back",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export type DeployOutcome = (typeof DEPLOY_OUTCOMES)[number];
