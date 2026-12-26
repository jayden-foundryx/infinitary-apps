import { join } from "node:path";
import { builtHere } from "@core/update/repositoryBuild";
import { createRepositoryBuilder, managedFolder } from "@core/update/repositoryBuilder";
import { claimSwap } from "@core/update/repositorySwap";
import type { RepositoryUpdateDriver } from "@core/update/repositoryUpdates";
import { app } from "electron";
import { bundleOf } from "../runReopen";

/**
 * The Electron side of an app that builds its own updates (docs/alpha.md,
 * "Updates built on this Mac"): which bundle this process is, whether macOS
 * runs it from Applications, and quitting it for the swap. Undefined where
 * this process runs from no bundle.
 */
export function createRepositoryUpdateDriver(
  prepareRestart: () => Promise<void>,
): RepositoryUpdateDriver | undefined {
  const bundle = bundleOf(process.execPath);
  if (!bundle) return undefined;
  return createRepositoryBuilder({
    bundle,
    inApplications: () => app.isInApplicationsFolder(),
    log: join(app.getPath("userData"), "logs", "app-update.log"),
    // The app must not go before its asynchronous task and session shutdown has.
    quit: async () => {
      await prepareRestart();
      app.quit();
    },
  });
}

/** Tells a swap waiting for this app that its main process runs. */
export function claimRepositorySwap(app: Parameters<typeof builtHere>[0]): void {
  if (app.resourcesDir && builtHere(app)) void claimSwap(managedFolder(), app.resourcesDir);
}
