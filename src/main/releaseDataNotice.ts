import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { dialog } from "electron";

/** In the development folder once a window told the person: a run from source says it once. */
export const RELEASE_DATA_TOLD_FILE = "release-data-told";

const isThere = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** What starts a run from source on the installed app's data (./userDataDir.ts `runFlavor`). */
const ASK = "INFINITARY_RELEASE_DATA=1";

/**
 * Says that a run from source opens the development folder, that the work in
 * the installed app's folder is still there, and how to open it
 * (docs/saved-data-compatibility.md, "A run from source"). A developer whose
 * work sits there would otherwise read the empty window as work lost. Only
 * where that folder holds a record; it is looked at, never opened or changed.
 *
 * A window says it once, in a box and in its terminal. A run with no window
 * and a hidden one say it in their output alone and leave the box to come.
 * Answers once it is said; the box stays open while the app starts.
 */
export async function sayReleaseDataIsElsewhere(input: {
  release: string;
  own: string;
  windowless: boolean;
  hidden: boolean;
}): Promise<void> {
  const { release, own } = input;
  const told = join(own, RELEASE_DATA_TOLD_FILE);
  if (!(await isThere(join(release, "firstmate.db"))) || (await isThere(told))) return;
  const message = m.sourceRunReleaseTitle();
  const detail = m.sourceRunReleaseText({ own, release, setting: ASK });
  console.warn(`[data folder] ${message}. ${detail}`);
  if (input.windowless || input.hidden) return;
  void dialog
    .showMessageBox({ type: "info", title: "Infinitary", message, detail })
    .then(() => writeFile(told, "", { mode: 0o600 }))
    .catch((error: unknown) => {
      console.warn(`[data folder] could not show this once: ${(error as Error).message}`);
    });
}
