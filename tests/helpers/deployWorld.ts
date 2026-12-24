import { mkdir, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { CardAction } from "@shared/cards";
import { DEPLOY_PASS, type DeployRecipe } from "@shared/deploys";
import { type Connection, Server, utils } from "ssh2";
import { vi } from "vitest";
import type { DeployCard } from "../../src/core/deploys/deployCards";
import { deployCommandsFor } from "../../src/core/deploys/deployFacade";
import { DeployStore } from "../../src/core/deploys/deployStore";
import { Deploys } from "../../src/core/deploys/deploys";
import { DeployVersions } from "../../src/core/deploys/deployVersions";
import { hostKeyFingerprint } from "../../src/core/deploys/ssh";
import { ProtectedSecrets } from "../../src/core/secrets/protected";
import { SecretsSettings } from "../../src/core/secrets/settings";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git";
import { disposableCustody } from "./disposableCustody";
import { scratchDir } from "./scratchDirs";

/**
 * A home that deploys (docs/deploys.md) for the deploy tests: the real
 * service, Secrets over disposable custody, a real git project, and an SSH
 * server on this computer's loopback address standing in for the person's.
 * Every key is made here for one run. No test reaches another machine.
 */

type Answer = { out?: string; err?: string; code?: number; hangs?: true };

/**
 * A key made for one run. ssh2's generator drops a public key's leading zero
 * byte, one key in 256, and writes one nothing can read; it reads such a key
 * well when ssh-keygen wrote it. So a broken one is made again.
 */
function newKey() {
  for (;;) {
    const key = utils.generateKeyPairSync("ed25519");
    if (!(utils.parseKey(key.private) instanceof Error)) return key;
  }
}

/** The stand-in server: it takes one user's key and answers commands from a table. */
export async function standInServer(userKey: { public: string }) {
  let hostKey = newKey();
  const allowed = utils.parseKey(userKey.public);
  if (allowed instanceof Error) throw allowed;
  const commands: string[] = [];
  const signIns: string[] = [];
  const answers = new Map<string, Answer>();
  const open = new Set<Connection>();
  let server: Server;
  let port = 0;
  const listen = async () => {
    server = new Server({ hostKeys: [hostKey.private] }, (client) => {
      open.add(client);
      client.on("close", () => open.delete(client));
      client.on("error", () => {});
      client.on("authentication", (context) => {
        signIns.push(context.method);
        if (
          context.method === "publickey" &&
          context.key.data.equals(allowed.getPublicSSH()) &&
          (!context.signature ||
            allowed.verify(context.blob as Buffer, context.signature, context.hashAlgo) === true)
        )
          context.accept();
        else context.reject(["publickey"]);
      });
      client.on("session", (accept) => {
        accept().on("exec", (acceptExec, _reject, info) => {
          commands.push(info.command);
          const answer = answers.get(info.command) ?? {};
          const channel = acceptExec();
          if (answer.out) channel.write(answer.out);
          if (answer.err) channel.stderr.write(answer.err);
          if (answer.hangs) return;
          channel.exit(answer.code ?? 0);
          channel.end();
        });
      });
    });
    await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  };
  const close = async () => {
    for (const client of open) client.end();
    await new Promise<void>((done) => server.close(() => done()));
  };
  await listen();
  const fingerprint = () => {
    const parsed = utils.parseKey(hostKey.public);
    if (parsed instanceof Error) throw parsed;
    return hostKeyFingerprint(parsed.getPublicSSH());
  };
  return {
    commands,
    signIns,
    answers,
    fingerprint,
    port: () => port,
    close,
    /** The same address answers with another host key, as a reinstalled or impersonated server does. */
    changeHostKey: async () => {
      await close();
      hostKey = newKey();
      await listen();
    },
  };
}

export const PROJECT = "harbour-site";
export const SSH_KEY_REF = "deploy-key";
export const TOKEN_REF = "registry-token";
export const TOKEN_VALUE = "invented+registry/token-4417";

export async function deployWorld(options: { now?: () => number } = {}) {
  const dir = scratchDir("deploys-");
  const project = join(dir, "project");
  await mkdir(project);
  const commit = async (subject: string, files: Record<string, string> = {}) => {
    for (const [name, text] of Object.entries(files)) await writeFile(join(project, name), text);
    await git(project, ["add", "-A"]);
    await git(project, [...APP_GIT_IDENTITY, "commit", "--allow-empty", "-m", subject]);
    return (await git(project, ["rev-parse", "HEAD"])).trim();
  };
  await git(project, ["init", "-q"]);
  const first = await commit("Raise the harbour light");
  const second = await commit("Mend the <b>pier</b>");

  const userKey = newKey();
  const server = await standInServer(userKey);

  const db = openDatabase(join(dir, "data"));
  const tasks = new TaskService({ db });
  const operation = (id: string, deliverable: "operation" | "change" = "operation") => {
    seedTask(tasks, {
      id,
      title: `Deploy task ${id}`,
      status: "running",
      repoId: PROJECT,
      worktreeDir: project,
      shape: { deliverable } as never,
    });
    return id;
  };

  const cards = new Map<string, DeployCard>();
  const secretCards: { id: string; actions: CardAction[] }[] = [];
  const told: { task: string; words: string }[] = [];
  /** Whether the press comes from the first mate's computer's own window. */
  const captain = { here: true };
  const store = new DeployStore(db);
  const custody = disposableCustody();
  let deploys: Deploys;

  const secrets = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir: join(dir, "secrets"),
        custody,
        initialize,
        environment: () => ({ PATH: process.env.PATH }),
        authentication: { available: async () => true, confirm: async () => true },
        deployHolds: (refs) => deploys.holds(refs),
      }),
    raise: (card) => {
      secretCards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
    settled: () => {},
  });
  const add = (ref: string, value: string, alwaysAllowed = true) =>
    secrets.put({
      ref,
      label: ref,
      value,
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
      alwaysAllowed,
    });
  await add(SSH_KEY_REF, userKey.private);
  await add(TOKEN_REF, TOKEN_VALUE);

  const start = () => {
    deploys = new Deploys({
      store,
      tasks: {
        get: (id) => tasks.get(id),
        open: (record) => !TaskService.isClosed(record),
      },
      project: () => "Harbour site",
      versions: new DeployVersions(join(dir, "copies")),
      secrets: {
        references: async () =>
          (await secrets.commandFor({ task: "" }).list()).map((secret) => secret.ref),
        use: (input) => secrets.use(input),
      },
      raise: (card) => {
        cards.set(card.id, card);
      },
      withdraw: (id) => {
        cards.delete(id);
      },
      captainHere: () => captain.here,
      tell: (task, _once, words) => {
        told.push({ task, words });
      },
      ...(options.now ? { now: options.now } : {}),
    });
  };
  start();
  secrets.registerBroker({ id: "deploy", prepare: (input) => deploys.broker.prepare(input) });

  /** The captain's press as `CardActions` makes it: checked first, then the pass is spent and the card closes. */
  const press = async (card: DeployCard, which: "yes" | "no", source = "chrome") => {
    const action = card.actions.find((one) => !!one.declines === (which === "no"));
    if (!action) throw new Error("The card has no such button.");
    deploys.press({ id: card.id, author: "host" }, action, source);
    cards.delete(card.id);
    await deploys.decide(passOf(card, which));
  };
  const cardNamed = (words: string) =>
    vi.waitFor(() => {
      const card = [...cards.values()].find((one) => one.title.includes(words));
      if (!card)
        throw new Error(
          `No card "${words}"; up: ${[...cards.values()].map((one) => one.title).join(", ")}`,
        );
      return card;
    });
  const state = (task: string) => deploys.status(task).deploy?.state;
  const reaches = (task: string, wanted: string) =>
    vi.waitFor(() => {
      if (state(task) !== wanted) throw new Error(`${task} is ${state(task)}, not ${wanted}.`);
    });
  /** Runs one step to its end. */
  const step = async (task: string, name: Parameters<Deploys["step"]>[1]) => {
    deploys.step(task, name);
    return vi.waitFor(
      () => {
        const record = deploys.status(task).deploy?.steps[name];
        if (!record || record.state === "running") throw new Error(`${name} is still running.`);
        return record;
      },
      { timeout: 15_000 },
    );
  };

  return {
    dir,
    project,
    commit,
    versions: { first, second },
    server,
    store,
    tasks,
    secrets,
    add,
    cards,
    secretCards,
    told,
    captain,
    operation,
    press,
    cardNamed,
    reaches,
    state,
    step,
    deploys: () => deploys,
    commands: (task: string) => deployCommandsFor(deploys, task),
    recipe: (change: Partial<DeployRecipe> = {}): Record<string, unknown> => ({
      server: "production",
      production: true,
      ssh: { host: "127.0.0.1", port: server.port(), user: "deployer", key: SSH_KEY_REF },
      steps: {
        deploy: [{ on: "server", run: "release {version}" }],
        verify: [{ on: "server", run: "live-version {version}" }],
        rollback: [{ on: "server", run: "release {previous}" }],
      },
      ...change,
    }),
    /** Proposes a recipe and presses its card. */
    approve: async (task: string, recipe: Record<string, unknown>) => {
      const answer = await deploys.propose(task, recipe);
      if (answer.state === "waiting")
        await press(await cardNamed(`deploys to ${recipe.server}`), "yes");
    },
    /** Starts a deploy and trusts the stand-in's host key when asked. */
    begin: async (task: string, server: string, version: string) => {
      await deploys.start(task, { server, version });
      await vi.waitFor(() => {
        if (["preparing", "queued"].includes(state(task) ?? ""))
          throw new Error("Still preparing.");
      });
      if (state(task) === "host-key") await press(await cardNamed("Trust the server"), "yes");
      await vi.waitFor(() => {
        if (!["confirm", "ready"].includes(state(task) ?? ""))
          throw new Error(`Still ${state(task)}.`);
      });
    },
    /** The app stops and starts again over the same data. */
    restart: () => {
      cards.clear();
      start();
      deploys.resume();
    },
    close: async () => {
      for (const run of store.openRuns()) deploys.taskClosed(run.taskId);
      await server.close();
      db.close();
    },
  };
}

/** The one-use pass a card's button carries. */
export function passOf(card: DeployCard, which: "yes" | "no"): string {
  const effect = card.actions.find((one) => !!one.declines === (which === "no"))?.effect;
  if (effect?.kind !== "host" || !effect.arg?.startsWith(DEPLOY_PASS)) throw new Error("No pass.");
  return effect.arg;
}

export type DeployWorld = Awaited<ReturnType<typeof deployWorld>>;
