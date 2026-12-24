import type { CardAction } from "@shared/cards";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import { seedProject } from "../../e2e/projectSeed";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "harbour";
const TASK_ID = "web-1";

/** The card's thread, read as it shows, and the task's record, read as it opens. */
export const asked: HomeRead[] = [
  ["inf:cards:thread", [CARD_ID]],
  ["inf:tasks:detail", [TASK_ID]],
];

type Input = {
  title: string;
  actions: CardAction[];
  project: { repoId: string; name: string; key: string };
  work: string;
};

/** A project with one task under way, and a card that waits on the captain. */
export default function seed(userDataDir: string, { title, actions, project, work }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    seedProject(db, {
      id: project.repoId,
      path: userDataDir,
      name: project.name,
      setupKind: "clone",
      origin: `https://github.com/o/${project.name}.git`,
      runsOn: null,
      delivery: "direct-pr",
      addedAt: Date.now(),
      key: project.key,
    });
    seedTask(new TaskService({ db, strict: true }), {
      id: TASK_ID,
      title: work,
      repoId: project.repoId,
      status: "idle",
      model: { provider: "fm-mock", id: "mock-1" },
    });
    new CardStore(db).upsert({
      id: CARD_ID,
      title,
      author: "firstmate",
      priority: 50,
      meta: "firstmate",
      body: "<p>The south harbour is open after the tide.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions,
    });
  } finally {
    db.close();
  }
}
