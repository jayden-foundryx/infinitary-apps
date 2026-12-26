import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { repositoryOf } from "../../../scripts/generate-self-source.mjs";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { releaseSource } from "./releaseSource";
import { builtHere } from "./repositoryBuild";
import { createInstalledUpdateChecker } from "./updateChecker";

// A packaged app built from a repository never reads the original's releases
// (docs/alpha.md, "Updates built on this Mac").

const COMMIT = "a".repeat(40);

function resources(record: unknown) {
  const dir = scratchDir("infinitary-build-record-");
  if (record !== undefined) writeFileSync(join(dir, "self-map.json"), JSON.stringify(record));
  return dir;
}

describe("what a packaged app was built from", () => {
  it("records a GitHub origin as its owner and name, never a sign-in in its address", () => {
    for (const address of [
      "https://github.com/someone/their-fork.git",
      "https://github.com/someone/their-fork",
      "https://token@github.com/someone/their-fork.git\n",
      "git@github.com:someone/their-fork.git",
      "ssh://git@github.com/someone/their-fork.git",
    ])
      expect(repositoryOf(address), address).toBe("someone/their-fork");
    for (const address of ["/Users/me/project", "https://example.com/someone/their-fork.git", ""])
      expect(repositoryOf(address), address).toBeNull();
  });

  it("is the recorded repository for a local package or a release of another repository", () => {
    const build = { repository: "someone/their-fork", commit: COMMIT };
    const resourcesDir = resources(build);
    expect(builtHere({ packaged: true, flavor: "dev", resourcesDir })).toEqual({ build });
    expect(builtHere({ packaged: true, flavor: "release", resourcesDir })).toEqual({ build });
    // A run from source has its own starter, or the made-up update.
    expect(builtHere({ packaged: false, flavor: "dev", resourcesDir })).toBeNull();
  });

  it("is nothing for a published release, with or without its repository's name", () => {
    for (const record of [
      { commit: COMMIT },
      { commit: COMMIT, repository: releaseSource.repository },
      undefined,
    ])
      expect(
        builtHere({ packaged: true, flavor: "release", resourcesDir: resources(record) }),
      ).toBeNull();
  });

  it("is unknown, never a release, for a local package with no usable record", () => {
    for (const record of [undefined, { commit: COMMIT, repository: null }, { repository: "a/b" }])
      expect(builtHere({ packaged: true, flavor: "dev", resourcesDir: resources(record) })).toEqual(
        { build: null },
      );
  });
});

describe("the installed app's checker", () => {
  it("asks only the repository on every path, even when the host gives it a release driver", async () => {
    const asked: string[] = [];
    const fetching = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      asked.push(String(url));
      return Response.json({ status: "identical", total_commits: 0, commits: [] });
    });
    const release = vi.fn(async () => ({ version: "99.0.0", releaseUrl: "https://example.com" }));
    try {
      for (const flavor of ["dev", "release"] as const) {
        const updates = createInstalledUpdateChecker({
          app: {
            version: "0.1.30",
            packaged: true,
            platform: "darwin",
            flavor,
            userDataDir: scratchDir("infinitary-update-data-"),
            resourcesDir: resources({ repository: "someone/their-fork", commit: COMMIT }),
          },
          macDriver: {
            installation: { kind: "direct" },
            check: release,
            checkVersion: release,
            download: async () => {},
            install: async () => {},
          } as never,
          openExternal: () => {},
        });
        expect(await updates.getStatus()).toMatchObject({
          currentVersion: COMMIT.slice(0, 7),
          updateAvailable: false,
          source: { branch: "main", behind: 0 },
        });
        await updates.checkNow();
        // No release channel to choose, and no release to follow another computer to.
        expect(updates.setChannel).toBeUndefined();
        expect(await updates.follow?.("99.0.0")).toEqual({ ok: false, reason: "installation" });
        expect(await updates.install()).toMatchObject({ ok: false });
      }
      expect(release).not.toHaveBeenCalled();
      expect(asked.length).toBeGreaterThan(0);
      for (const url of asked)
        expect(url).toMatch(/^https:\/\/api\.github\.com\/repos\/someone\/their-fork\//);
    } finally {
      fetching.mockRestore();
    }
  });
});
