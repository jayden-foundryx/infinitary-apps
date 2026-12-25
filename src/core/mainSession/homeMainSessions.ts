import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { CrewApproval } from "@shared/approvalMode";
import { loadImages } from "../attachments";
import type { CoreEventSink } from "../events";
import type { JobManager } from "../jobs/jobManager";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { FirstmateAgent } from "../orchestrator/firstmateAgent";
import { resolveModel } from "../orchestrator/firstmateModelPick";
import type { Flagship } from "../orchestrator/flagship";
import type { LocalOrchestratorSeat } from "../orchestrator/localOrchestrator";
import { TICK_PERIOD_MS, type Ticker } from "../orchestrator/ticker";
import type { AppPaths } from "../paths";
import type { ActionGateOptions } from "../policy/actionGateService";
import { trustedPlaces } from "../policy/trustedPlaces";
import { sessionPlaceWords } from "../prompts/mainSession";
import type { HomeQuota } from "../quota/homeQuota";
import type { HomeRouting } from "../routing/homeRouting";
import {
  LOCAL_MACHINE_ID,
  type SessionBinding,
  type SessionFactories,
  type SessionResume,
} from "../session/session";
import type { CardStore } from "../storage/cardStore";
import type { AppDatabase } from "../storage/db";
import type { HomeUsage } from "../storage/homeUsage";
import type { InboxStore } from "../storage/inboxStore";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { MainSessionApprovals } from "./approvals";
import { mainSessionCardStack } from "./cardStack";
import { carryOver } from "./carryOver";
import { boundaryFinder, sessionFolders, sessionHands } from "./hands";
import { MainSessions } from "./mainSessions";
import { mainSessionSpec } from "./preset";
import { stands } from "./scratch";
import { MainSessionStore } from "./store";

/**
 * Home wiring for the main sessions (docs/main-sessions.md): the captain's
 * repositories, the first mate's own model and account, and its inbox door.
 * Each session keeps its transcripts under `mainSessionsDir`, which moves
 * with the home, and its copies under `mainSessionScratchDir`, which stay.
 */
export function startMainSessions({
  db,
  paths,
  inbox,
  tasks,
  repos,
  settings,
  flagship,
  firstmate,
  localSeat,
  routing,
  homeQuota,
  sessionFactories,
  crew: { jobs, approval, cards, supervisor, decisions },
  recordUsage,
  usage,
  ticker,
  emit,
}: {
  db: AppDatabase;
  paths: AppPaths;
  inbox: InboxStore;
  tasks: TaskService;
  repos: Pick<RepoRegistry, "list">;
  settings: SettingsStore;
  flagship: Flagship;
  firstmate: Pick<FirstmateAgent, "handOver" | "pokeInbox">;
  /** The dev-only local seat, read as it stands. */
  localSeat: () => LocalOrchestratorSeat | undefined;
  routing: Pick<HomeRouting, "availableModels" | "capabilityFor" | "slots">;
  homeQuota: Pick<HomeQuota, "quota" | "noteCutOff">;
  sessionFactories: SessionFactories;
  /** What a session shares with the crew. */
  crew: {
    /** Runs each session's commands, inside its wall. */
    jobs: Pick<JobManager, "run" | "killForOwner">;
    approval: (machineId: string) => CrewApproval;
    cards: CardStore;
    supervisor: Pick<CrewSupervisor, "cards" | "cardActions" | "hostOps" | "overrides">;
    /** The model that reviews a call under Automatic review. */
    decisions: ActionGateOptions["models"];
  };
  recordUsage: HomeUsage["recordUsage"];
  usage: Pick<HomeUsage["usageStore"], "sessionDays">;
  ticker: Pick<Ticker, "now" | "register">;
  emit: CoreEventSink;
}): MainSessions {
  const store = new MainSessionStore(db);
  const foldersOf = (id: string) => sessionFolders(paths.mainSessionScratchDir, id);
  const boundary = boundaryFinder(paths.mainSessionScratchDir);
  const model = () =>
    resolveModel(
      {
        settings,
        flagship,
        availableModels: routing.availableModels,
        listedModels: () => routing.slots.listedOf(routing.availableModels()),
        slotsOf: (ref) => routing.slots.slotsOf(ref),
        readsPictures: (ref) => routing.capabilityFor(ref)?.input.includes("image"),
        quotaModels: () => homeQuota.quota.latestModels(),
      },
      localSeat(),
    );
  const account = () => {
    const picked = localSeat() ? undefined : model();
    return picked && flagship.resolveAccountId(picked.provider);
  };
  carryOver(store, tasks.projects, ticker.now());
  const repositories = () =>
    repos
      .list()
      // The personal workspace is the app's own, not one of the captain's repositories.
      .filter((repo) => repo.kind !== "personal")
      .map(({ id, name, path }) => ({ id, name, path: path ?? null }));
  const approvals = new MainSessionApprovals({
    store,
    inbox,
    cards,
    hostCards: supervisor.cards.hostCards,
    lane: MainSessions.laneOf,
    nameOf: (id) => store.session(id)?.name,
    approval,
    models: decisions,
    trusted: async (id) => {
      const held = new Set(store.session(id)?.repositoryIds);
      const places = repositories().filter((repo) => held.has(repo.id));
      return (await Promise.all(places.map((repo) => trustedPlaces(repo.path ?? "")))).flat();
    },
    now: ticker.now,
    changed: (id, entries) => sessions.approvalMoved(id, entries),
  });
  supervisor.hostOps.setMainSessionAsk((card, words) => approvals.answered(card, words));
  supervisor.overrides.setMainSessions(store);
  const sessions: MainSessions = new MainSessions({
    store,
    inbox,
    tasks,
    now: ticker.now,
    repositories,
    tokens: (chat, crew) => usage.sessionDays(chat, crew, ticker.now()),
    endPrograms: (owner) => jobs.killForOwner(owner),
    scratchDir: (id) => foldersOf(id).copies,
    stagingDir: (id) => foldersOf(id).staging,
    removeFiles: async () => {
      for (const dir of [paths.mainSessionsDir, paths.mainSessionScratchDir])
        await rm(dir, { recursive: true, force: true });
    },
    firstmate,
    cards: mainSessionCardStack(supervisor, tasks),
    approvals,
    open: async (id, holding, tools) => {
      const picked = model();
      // `MainSessions` reads `key` first, so a model that went meanwhile is only a retry.
      if (!picked) throw new Error("No signed-in model can answer now.");
      const local = localSeat();
      await local?.prepare?.();
      const binding: SessionBinding = local
        ? { backend: "pi", runtime: local.runtime, local: true }
        : await flagship.resolveBinding(picked.provider);
      const factory = sessionFactories[binding.backend];
      if (!factory) throw new Error(`Nothing on this computer runs ${picked.provider}.`);
      const folders = foldersOf(id);
      const recordDir = join(paths.mainSessionsDir, id, binding.backend);
      await mkdir(recordDir, { recursive: true });
      const held = await Promise.all(
        holding.repositories.map(async (repo) => ({
          ...repo,
          path: repo.path !== null && (await stands(repo.path)) ? repo.path : null,
        })),
      );
      const mode = () => approval(LOCAL_MACHINE_ID);
      const hands = await sessionHands({
        id,
        owner: MainSessions.laneOf(id),
        paths,
        repositories: held.flatMap((repo) => repo.path ?? []),
        runtime: binding.backend,
        boundary: await boundary(),
        jobs,
        approval: mode,
        actionGate: approvals.askFor(id),
      });
      const resume = await resumeOn(binding.backend, store.resume(id));
      const session = await factory.open(
        mainSessionSpec({
          owner: MainSessions.laneOf(id),
          place: { scratchDir: folders.copies, tempDir: folders.temp },
          binding,
          model: picked,
          tools: [...tools, ...hands.tools],
          reads: hands.reads,
          recordDir,
          ownDir: folders.own,
          clientDir: folders.client,
          ...(resume ? { resume } : {}),
          approval: mode,
          actionGate: approvals.askFor(id),
          summaryPoint: () => settings.getSummaryPoint(),
        }),
      );
      return {
        session,
        place: sessionPlaceWords({ ...holding, repositories: held, added: repositories() }),
        model: picked,
        resumed: resume !== undefined && session.takeRenewal() === undefined,
        ...(binding.accountId ? { accountId: binding.accountId } : {}),
      };
    },
    key: () => {
      const picked = model();
      return picked && `${picked.provider}/${picked.id} ${account() ?? ""}`;
    },
    pause: () => {
      const accountId = account();
      const pause = accountId ? flagship.pause(accountId) : undefined;
      return accountId && pause ? flagship.pauseSentence(accountId, pause) : undefined;
    },
    loadImages,
    usage: (id, opened, usage) =>
      recordUsage({
        taskId: MainSessions.laneOf(id),
        ...(opened.accountId ? { accountId: opened.accountId } : {}),
        model: opened.model,
        usage,
      }),
    cutOff: homeQuota.noteCutOff,
    push: (change) => emit("inf:main-sessions", change),
    log: (line) => console.warn(`[main-sessions] ${line}`),
  });
  tasks.onChange((change) => sessions.heard(change));
  ticker.register("main-sessions", TICK_PERIOD_MS, () => sessions.tick());
  return sessions;
}

/** Where the conversation resumes on this backend: another backend's record does not carry across. */
async function resumeOn(
  backend: SessionBinding["backend"],
  kept: SessionResume | undefined,
): Promise<SessionResume | undefined> {
  if (kept?.backend !== backend) return undefined;
  return kept.backend === "pi" && !(await stands(kept.sessionFile)) ? undefined : kept;
}
