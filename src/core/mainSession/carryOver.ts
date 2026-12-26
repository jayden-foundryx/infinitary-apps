import * as m from "@shared/i18n/messages.generated";
import { GENERAL_MAIN_SESSION, MAIN_SESSION_NAME_MAX } from "@shared/mainSession";
import { cutText } from "@shared/textCut";
import type { ProjectStore } from "../storage/projectStore";
import type { MainSessionStore } from "./store";

/**
 * Sessions from when each project had one (docs/main-sessions.md, "From one
 * session a project"): a row whose id is a project's and which holds
 * anything becomes a session of the captain's, with the project's name and
 * repositories and its id kept, so its entries, handovers, cards, inbox lane
 * and scratch copies stay its own. One nothing was said in goes. A project
 * archived or removed since had its conversation out of sight, so that one
 * comes back archived. Runs at every start and finds nothing after the first.
 */
export function carryOver(
  store: MainSessionStore,
  projects: Pick<ProjectStore, "get" | "repositoriesOf">,
  now: number,
): void {
  for (const session of store.sessions()) {
    if (session.id === GENERAL_MAIN_SESSION || session.name !== undefined) continue;
    if (store.dropUnused(session.id)) continue;
    const project = projects.get(session.id);
    const name = cutText(project?.name.trim() ?? "", MAIN_SESSION_NAME_MAX);
    store.save({
      ...session,
      name: name || m.mainSessionEarlier(),
      repositoryIds: projects
        .repositoriesOf(session.id)
        .filter((repo) => repo.kind !== "personal")
        .map((repo) => repo.id),
      ...(project && project.archivedAt === null ? {} : { archivedAt: now }),
    });
  }
}
