import { GENERAL_MAIN_SESSION } from "@shared/mainSession";
import { afterEach, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AppDatabase, openDatabase } from "../storage/db";
import { carryOver } from "./carryOver";
import { MainSessionStore } from "./store";

/** Sessions from when each project had one (docs/main-sessions.md, "From one session a project"). */
const projects: Parameters<typeof carryOver>[1] = {
  get: (id) =>
    ({
      harbor: { name: "Harbor", archivedAt: null },
      quay: { name: "Quay", archivedAt: 5 },
      empty: { name: "Empty", archivedAt: null },
    })[id] as never,
  repositoriesOf: (id) =>
    id === "removed"
      ? []
      : [
          { id: `${id}-web`, name: "web", kind: "project" },
          { id: `${id}-own`, name: "own", kind: "personal" },
        ],
};

let db: AppDatabase;
afterEach(() => db.close());

it("names each used row for its project with everything in it, and drops the unused ones", () => {
  db = openDatabase(scratchDir("carry-over-"));
  const store = new MainSessionStore(db);
  for (const [at, id] of ["harbor", "quay", "removed", GENERAL_MAIN_SESSION].entries()) {
    store.open(id, at + 1);
    store.add(id, { type: "captain", id: `said-${id}`, at: 1, text: "An idea" });
  }
  store.open("empty", 9);
  carryOver(store, projects, 100);
  carryOver(store, projects, 200);
  const byId = Object.fromEntries(store.sessions().map(({ id, ...rest }) => [id, rest]));
  expect(byId).toEqual({
    [GENERAL_MAIN_SESSION]: { createdAt: 4, repositoryIds: [] },
    harbor: { name: "Harbor", createdAt: 1, repositoryIds: ["harbor-web"] },
    quay: { name: "Quay", createdAt: 2, archivedAt: 100, repositoryIds: ["quay-web"] },
    removed: { name: "Earlier conversation", createdAt: 3, archivedAt: 100, repositoryIds: [] },
  });
  expect(store.entry("harbor", "said-harbor")).toMatchObject({ text: "An idea" });
});
