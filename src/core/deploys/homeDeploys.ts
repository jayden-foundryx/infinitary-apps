import { join } from "node:path";
import { askedInFrontOf } from "../devices/askedInFrontOf";
import type { HomeDevices } from "../devices/homeDevices";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { AppPaths } from "../paths";
import type { SecretsSettings } from "../secrets/settings";
import type { AppDatabase } from "../storage/db";
import { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { DeployStore } from "./deployStore";
import { Deploys } from "./deploys";
import { DeployVersions } from "./deployVersions";

/** The home's deploys (docs/deploys.md), built before Secrets, whose lock and cards they answer. */
export function startHomeDeploys({
  db,
  paths,
  tasks,
  repos,
  devices,
  supervisor,
  secrets,
}: {
  db: AppDatabase;
  paths: Pick<AppPaths, "userData">;
  tasks: TaskService;
  repos: Pick<RepoRegistry, "get">;
  devices: HomeDevices["pairing"];
  supervisor: Pick<CrewSupervisor, "cards" | "hostOps" | "steer">;
  /** Opened after this; read only once a deploy asks. */
  secrets: () => Pick<SecretsSettings, "commandFor" | "use">;
}): Deploys {
  const { hostCards } = supervisor.cards;
  const deploys = new Deploys({
    store: new DeployStore(db),
    tasks: {
      get: (id) => tasks.get(id),
      open: (record) => !TaskService.isClosed(record),
    },
    project: (repoId) => repos.get(repoId)?.name,
    versions: new DeployVersions(join(paths.userData, "deploys")),
    secrets: {
      references: async () =>
        (await secrets().commandFor({ task: "" }).list()).map((secret) => secret.ref),
      use: (input) => secrets().use(input),
    },
    raise: (card) => hostCards.raiseHostCard(card),
    withdraw: (id, reason) => hostCards.withdrawHostCard(id, reason),
    captainHere: () => askedInFrontOf(null, () => devices.list()),
    tell: (taskId, once, words) => supervisor.steer.deployChanged(taskId, once, words),
  });
  supervisor.hostOps.setDeployPress((card, chosen, source) => deploys.press(card, chosen, source));
  tasks.onChange(({ taskIds }) => {
    for (const id of taskIds) {
      const task = tasks.get(id);
      if (!task || TaskService.isClosed(task)) deploys.taskClosed(id);
    }
  });
  return deploys;
}
