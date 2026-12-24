import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dialog } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { RELEASE_DATA_TOLD_FILE, sayReleaseDataIsElsewhere } from "./releaseDataNotice";
import { releaseDataAsk } from "./runReopen";
import { carriedRunEnv } from "./startAtBootContext";

vi.mock("electron", () => ({
  app: {},
  dialog: { showMessageBox: vi.fn(async () => ({ response: 0 })) },
}));

const box = vi.mocked(dialog.showMessageBox);

describe("the word that the installed app's work is in its own folder", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  beforeEach(() => {
    warn.mockClear();
    box.mockClear();
  });

  function folders(record = true) {
    const release = scratchDir("infinitary-notice-release-");
    const own = scratchDir("infinitary-notice-own-");
    if (record) writeFileSync(join(release, "firstmate.db"), "record");
    return { release, own, windowless: false, hidden: false };
  }

  it("a window says it once, naming both folders and the setting, and leaves the release folder as it is", async () => {
    const at = folders();
    await sayReleaseDataIsElsewhere(at);
    await vi.waitFor(() => expect(existsSync(join(at.own, RELEASE_DATA_TOLD_FILE))).toBe(true));
    await sayReleaseDataIsElsewhere(at);

    expect(box).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    const said = String(warn.mock.calls[0]?.[0]);
    for (const part of [at.own, at.release, "INFINITARY_RELEASE_DATA=1"])
      expect(said).toContain(part);
    expect(readdirSync(at.release)).toEqual(["firstmate.db"]);
  });

  it("says nothing where the installed app left no record", async () => {
    await sayReleaseDataIsElsewhere(folders(false));
    expect(box).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["windowless", "hidden"])(
    "a %s run says it in its output and leaves the box to come",
    async (kind) => {
      const at = { ...folders(), [kind]: true };
      await sayReleaseDataIsElsewhere(at);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(box).not.toHaveBeenCalled();
      expect(existsSync(join(at.own, RELEASE_DATA_TOLD_FILE))).toBe(false);
    },
  );
});

describe("the ask for the installed app's data goes with the runs this one starts", () => {
  it("a start at boot and a window opened beside a run carry it", () => {
    const env = { INFINITARY_RELEASE_DATA: "1", UNRELATED: "x" };
    expect(carriedRunEnv(env)).toEqual({ INFINITARY_RELEASE_DATA: "1" });
    expect(releaseDataAsk(env)).toEqual({ INFINITARY_RELEASE_DATA: "1" });
    expect(releaseDataAsk({ UNRELATED: "x" })).toEqual({});
  });
});
