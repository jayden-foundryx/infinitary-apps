import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { RepositoryBuild } from "@core/update/repositoryBuild";
import {
  type RepositoryUpdateDriver,
  RepositoryUpdateProblem,
} from "@core/update/repositoryUpdates";
import { settingFrom } from "@shared/envSettings";
import { UPDATE_BUILD_STEPS } from "@shared/update";

/**
 * An app built from a repository, stood in for a development or test run
 * whose `INFINITARY_REPOSITORY_UPDATE_STAND_IN` says, as JSON, the
 * repository, the commit, the address that answers for GitHub, the commit a
 * build makes and a folder. Each step of a build waits for a file of its name there, whose
 * words, when it has any, stop the update; and the swap, where a packaged
 * app would be replaced, writes the commit to `swapped` and ends the app. The real
 * update controller, the crew's save and every request around them run as a
 * packaged app's would (tests/e2e/repository-update.spec.ts). A packaged
 * build never reads it.
 */
export function repositoryUpdateStandIn(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean,
  end: () => void,
): { build: RepositoryBuild; api: string; driver: RepositoryUpdateDriver } | undefined {
  if (packaged) return undefined;
  const given = settingFrom(env, "REPOSITORY_UPDATE_STAND_IN")?.trim();
  if (!given) return undefined;
  const { repository, commit, api, builds, dir } = JSON.parse(given) as RepositoryBuild & {
    api: string;
    builds: string;
    dir: string;
  };
  const wordsOf = (name: string) => readFile(join(dir, name), "utf8").catch(() => null);
  return {
    build: { repository, commit },
    api,
    driver: {
      lastProblem: async () => null,
      prepare: async (_build, { signal, step }) => {
        for (const name of UPDATE_BUILD_STEPS) {
          step(name);
          let words = await wordsOf(name);
          while (words === null) {
            await sleep(50, undefined, { signal });
            words = await wordsOf(name);
          }
          if (words) throw new RepositoryUpdateProblem(words);
        }
        return builds;
      },
      swap: async (_build, to) => {
        await writeFile(join(dir, "swapped"), to);
        end();
      },
    },
  };
}
