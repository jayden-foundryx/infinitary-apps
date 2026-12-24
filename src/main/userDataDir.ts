import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OWN_IDENTITY, readSpellings, type Spelling } from "@shared/codeNames";
import { settingFrom } from "@shared/envSettings";
import {
  BUILD_FLAVOR_KEY,
  type BuildFlavor,
  OLDER_BUILD_FLAVOR_KEY,
  RELEASE_DATA_SETTING,
  userDataFolderOf,
} from "@shared/userDataFolders";

/**
 * Which userData directory this process opens (src/shared/userDataFolders.ts
 * names the folders). Decided once, at the top of main, before the
 * single-instance lock or any path helper reads userData.
 */
export type UserDataChoice =
  /** `INFINITARY_USER_DATA_DIR` on an unpackaged run: e2e and throwaway dev state. */
  | { kind: "isolated"; dir: string }
  /**
   * Chromium's `--user-data-dir` already set userData (the release launch
   * gate boots into a throwaway profile this way); it is left alone.
   */
  | { kind: "switch" }
  | { kind: "flavor"; flavor: BuildFlavor; dir: string };

export type UserDataInput = {
  packaged: boolean;
  env: Record<string, string | undefined>;
  hasUserDataDirSwitch: boolean;
  /** Electron's `appData` path. */
  appData: string;
  /** The app's own package.json, read only for a packaged build. */
  readAppPackageJson: () => string;
  /** Whose folders this run opens (`folderSpellingFor`); this build's own unless given. */
  spelling?: Spelling;
};

export function chooseUserDataDir(input: UserDataInput): UserDataChoice {
  // Ignored in packaged builds: a release never takes its data dir from the
  // environment.
  const isolated = input.packaged ? undefined : settingFrom(input.env, "USER_DATA_DIR")?.trim();
  if (isolated) return { kind: "isolated", dir: isolated };
  if (input.hasUserDataDirSwitch) return { kind: "switch" };
  const flavor = runFlavor({ ...input, isolated: false });
  const spelling = input.spelling ?? OWN_IDENTITY;
  return { kind: "flavor", flavor, dir: join(input.appData, userDataFolderOf(spelling, flavor)) };
}

/**
 * Whose data folders this run opens: this build's own identity's
 * (`OWN_IDENTITY`, `@shared/codeNames`). A development run may stand in Infinitary's with
 * `INFINITARY_FOLDER_SPELLING=inf`, so it opens its flavor's folder and first moves
 * Firstmate 3000's of that flavor into it: the one-time move, rehearsed on a throwaway
 * home (docs/saved-data-compatibility.md, "The one-time move"). A packaged
 * app ignores it.
 */
export function folderSpellingFor(input: {
  packaged: boolean;
  env: Record<string, string | undefined>;
}): Spelling {
  if (input.packaged) return OWN_IDENTITY;
  return (
    readSpellings([settingFrom(input.env, "FOLDER_SPELLING")?.trim() ?? ""])?.[0] ?? OWN_IDENTITY
  );
}

/**
 * The flavor whose folders and background labels a run uses
 * (src/shared/userDataFolders.ts): a packaged build's own, from its stamp;
 * and a run from source (`pnpm dev`, `pnpm start`) the development flavor's,
 * which it shares with the local dev bundle, so newer source never migrates
 * the installed app's record and never takes its background label. Only a
 * person who asks with `INFINITARY_RELEASE_DATA=1` gets the release's from
 * source, and never on a run a test or an experiment isolated - its data
 * folder or its work folder named.
 */
export function runFlavor(input: {
  packaged: boolean;
  env: Record<string, string | undefined>;
  readAppPackageJson: () => string;
  isolated: boolean;
}): BuildFlavor {
  if (input.packaged) return packagedFlavor(input.readAppPackageJson);
  const asked = settingFrom(input.env, RELEASE_DATA_SETTING)?.trim() === "1";
  return asked && !input.isolated ? "release" : "dev";
}

/**
 * Whether something isolates a run from source from the person's own
 * folders: its data folder named (`INFINITARY_USER_DATA_DIR`, Chromium's
 * `--user-data-dir`, or a folder a test handed the window) or its work folder
 * named (`INFINITARY_HELPER_DATA_DIR`). Every name a run derives from its
 * flavor - its folders, its background and run labels, its standby lock, the
 * folder it looks for on another computer - reads `runFlavor` with this.
 */
export function sourceRunIsolated(input: {
  env: Record<string, string | undefined>;
  hasUserDataDirSwitch: boolean;
  isolatedUserData?: string | undefined;
}): boolean {
  return (
    Boolean(settingFrom(input.env, "HELPER_DATA_DIR")?.trim()) ||
    Boolean(input.isolatedUserData) ||
    Boolean(settingFrom(input.env, "USER_DATA_DIR")?.trim()) ||
    input.hasUserDataDirSwitch
  );
}

/**
 * Whether the window stays hidden: on a test's isolated folder, and on a development run that asks
 * (`INFINITARY_HIDE_WINDOW=1`), as an e2e run from source with no isolated folder does (captain
 * directive: e2e runs are windowless). A packaged app always shows it.
 */
export function windowStaysHidden(input: {
  packaged: boolean;
  env: Record<string, string | undefined>;
  choice: UserDataChoice;
}): boolean {
  return (
    input.choice.kind === "isolated" ||
    (!input.packaged && settingFrom(input.env, "HIDE_WINDOW") === "1")
  );
}

/**
 * A packaged build is the release unless its package.json carries the dev
 * stamp. An unreadable or unparseable file reads as the release: the
 * installed app must keep opening the folder it always has.
 */
export function packagedFlavor(readAppPackageJson: () => string): BuildFlavor {
  try {
    const parsed: unknown = JSON.parse(readAppPackageJson());
    if (
      parsed &&
      typeof parsed === "object" &&
      [BUILD_FLAVOR_KEY, OLDER_BUILD_FLAVOR_KEY].some((key) => Reflect.get(parsed, key) === "dev")
    ) {
      return "dev";
    }
  } catch {}
  return "release";
}

export function readPackageJsonAt(appPath: string): () => string {
  return () => readFileSync(join(appPath, "package.json"), "utf8");
}
