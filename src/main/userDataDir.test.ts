import { describe, expect, it } from "vitest";
import {
  chooseUserDataDir,
  folderSpellingFor,
  runFlavor,
  sourceRunIsolated,
  type UserDataInput,
} from "./userDataDir";

const appData = "/Users/someone/Library/Application Support";

function input(overrides: Partial<UserDataInput> = {}): UserDataInput {
  return {
    packaged: false,
    env: {},
    hasUserDataDirSwitch: false,
    appData,
    readAppPackageJson: () => {
      throw new Error("an unpackaged run never reads the app's package.json");
    },
    ...overrides,
  };
}

const releasePackageJson = () => JSON.stringify({ name: "infinitary", version: "0.1.1" });
const devBundlePackageJson = () =>
  JSON.stringify({ name: "infinitary", version: "0.1.1", infinitaryBuildFlavor: "dev" });

describe("chooseUserDataDir", () => {
  // A newer source can migrate the record past what the installed app opens.
  it("opens the development folder on an unpackaged run, never the release's", () => {
    expect(chooseUserDataDir(input())).toEqual({
      kind: "flavor",
      flavor: "dev",
      dir: `${appData}/infinitary-dev`,
    });
  });

  it("opens the release's folder from source only when asked with INFINITARY_RELEASE_DATA=1", () => {
    expect(chooseUserDataDir(input({ env: { INFINITARY_RELEASE_DATA: "1" } }))).toEqual({
      kind: "flavor",
      flavor: "release",
      dir: `${appData}/infinitary`,
    });
    for (const value of ["", "0", "yes"])
      expect(chooseUserDataDir(input({ env: { INFINITARY_RELEASE_DATA: value } }))).toMatchObject({
        flavor: "dev",
      });
  });

  it("keeps an isolated or switched folder whatever the ask for the release's data", () => {
    const env = { INFINITARY_RELEASE_DATA: "1" };
    expect(
      chooseUserDataDir(input({ env: { ...env, INFINITARY_USER_DATA_DIR: "/tmp/e2e" } })),
    ).toEqual({ kind: "isolated", dir: "/tmp/e2e" });
    expect(chooseUserDataDir(input({ env, hasUserDataDirSwitch: true }))).toEqual({
      kind: "switch",
    });
  });

  it("never lets the ask move a packaged development build onto the release's folder", () => {
    expect(
      chooseUserDataDir(
        input({
          packaged: true,
          env: { INFINITARY_RELEASE_DATA: "1" },
          readAppPackageJson: devBundlePackageJson,
        }),
      ),
    ).toMatchObject({ flavor: "dev" });
  });

  it("opens the dev folder in the local dev bundle", () => {
    expect(
      chooseUserDataDir(input({ packaged: true, readAppPackageJson: devBundlePackageJson })),
    ).toEqual({ kind: "flavor", flavor: "dev", dir: `${appData}/infinitary-dev` });
    // Stamped under Firstmate 3000's older key, it is still the dev bundle.
    const older = () =>
      JSON.stringify({ name: "firstmate-3000", version: "0.1.1", fm3000BuildFlavor: "dev" });
    expect(chooseUserDataDir(input({ packaged: true, readAppPackageJson: older }))).toMatchObject({
      flavor: "dev",
    });
  });

  it("opens the release's own folder, Infinitary's", () => {
    expect(
      chooseUserDataDir(input({ packaged: true, readAppPackageJson: releasePackageJson })),
    ).toEqual({ kind: "flavor", flavor: "release", dir: `${appData}/infinitary` });
  });

  it("reads an unreadable or foreign package.json as the release", () => {
    for (const readAppPackageJson of [
      () => {
        throw new Error("ENOENT");
      },
      () => "not json",
      () => JSON.stringify({ infinitaryBuildFlavor: "something-else" }),
    ]) {
      expect(chooseUserDataDir(input({ packaged: true, readAppPackageJson }))).toMatchObject({
        flavor: "release",
        dir: `${appData}/infinitary`,
      });
    }
  });

  it("lets INFINITARY_USER_DATA_DIR win on an unpackaged run", () => {
    expect(
      chooseUserDataDir(
        input({ env: { INFINITARY_USER_DATA_DIR: " /tmp/e2e " }, hasUserDataDirSwitch: true }),
      ),
    ).toEqual({ kind: "isolated", dir: "/tmp/e2e" });
  });

  it("never takes a packaged build's data dir from the environment", () => {
    expect(
      chooseUserDataDir(
        input({
          packaged: true,
          env: { FM3000_USER_DATA_DIR: "/tmp/e2e" },
          readAppPackageJson: releasePackageJson,
        }),
      ),
    ).toMatchObject({ kind: "flavor", flavor: "release" });
  });

  it("leaves Chromium's --user-data-dir in charge", () => {
    expect(
      chooseUserDataDir(
        input({
          packaged: true,
          hasUserDataDirSwitch: true,
          readAppPackageJson: releasePackageJson,
        }),
      ),
    ).toEqual({ kind: "switch" });
  });

  it("opens Firstmate 3000's own folder when a run from source stands in its spelling", () => {
    const spelling = folderSpellingFor({ packaged: false, env: { FM3000_FOLDER_SPELLING: "fm" } });
    expect(chooseUserDataDir(input({ spelling }))).toEqual({
      kind: "flavor",
      flavor: "dev",
      dir: `${appData}/firstmate-3000-dev`,
    });
  });

  it("never lets a packaged build stand in another spelling's folders", () => {
    expect(folderSpellingFor({ packaged: true, env: { INFINITARY_FOLDER_SPELLING: "fm" } })).toBe(
      "inf",
    );
    expect(folderSpellingFor({ packaged: false, env: { FM3000_FOLDER_SPELLING: "x" } })).toBe(
      "inf",
    );
  });
});

describe("runFlavor", () => {
  const unreadable = () => {
    throw new Error("an unpackaged run never reads the app's package.json");
  };

  // The work folder and the background's label follow the same flavor as the
  // window's folder, so a run from source takes the installed app's only when
  // asked, and a test's isolated run never does.
  it("gives a run from source the release's names only when asked and nothing isolates it", () => {
    const source = { packaged: false, readAppPackageJson: unreadable };
    const asked = { INFINITARY_RELEASE_DATA: "1" };
    expect(runFlavor({ ...source, env: {}, isolated: false })).toBe("dev");
    expect(runFlavor({ ...source, env: {}, isolated: true })).toBe("dev");
    expect(runFlavor({ ...source, env: asked, isolated: false })).toBe("release");
    expect(runFlavor({ ...source, env: asked, isolated: true })).toBe("dev");
  });

  it("keeps a packaged build's own flavor, isolated or not", () => {
    for (const isolated of [false, true]) {
      expect(
        runFlavor({ packaged: true, env: {}, readAppPackageJson: devBundlePackageJson, isolated }),
      ).toBe("dev");
      expect(
        runFlavor({ packaged: true, env: {}, readAppPackageJson: releasePackageJson, isolated }),
      ).toBe("release");
    }
  });
});

// The review of piece 1 (F3): every name a run derives from its flavor - its
// run label, its standby lock, the folder it looks for on another computer -
// reads one isolation rule, so a run asked for the installed app's data names
// its folders throughout while a test's isolated run never does.
describe("sourceRunIsolated", () => {
  it("reads a plain pnpm dev as not isolated", () => {
    expect(sourceRunIsolated({ env: {}, hasUserDataDirSwitch: false })).toBe(false);
  });

  it("reads a named data folder, work folder, switch or test folder as isolated", () => {
    for (const env of [
      { INFINITARY_USER_DATA_DIR: "/tmp/scratch" },
      { INFINITARY_HELPER_DATA_DIR: "/tmp/work" },
    ])
      expect(sourceRunIsolated({ env, hasUserDataDirSwitch: false })).toBe(true);
    expect(sourceRunIsolated({ env: {}, hasUserDataDirSwitch: true })).toBe(true);
    expect(
      sourceRunIsolated({ env: {}, hasUserDataDirSwitch: false, isolatedUserData: "/tmp/scratch" }),
    ).toBe(true);
  });

  it("reads a blank setting as not set", () => {
    expect(
      sourceRunIsolated({ env: { INFINITARY_USER_DATA_DIR: "  " }, hasUserDataDirSwitch: false }),
    ).toBe(false);
  });
});
