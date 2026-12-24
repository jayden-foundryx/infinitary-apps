import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchDir } from "../helpers/scratchDirs";

/**
 * Makes the app under test read its first mate as one from before main
 * sessions (docs/main-sessions.md), as a window that controls an older
 * computer does: the requests are refused and nothing lists the change, so
 * the window keeps the first mate's own conversation and the card stack on
 * its stage. The journeys written on that home keep testing it; a journey
 * about the main sessions' home asks for it (`LaunchOptions.mainSessions`).
 *
 * It is a file Electron runs before the app's own entry, so the first
 * request of the first window is already refused; the app has no hook for it.
 */
export function earlierHomeArgs(): string[] {
  const file = join(scratchDir("infinitary-earlier-home-"), "earlierHome.cjs");
  writeFileSync(
    file,
    `const { app, ipcMain } = require("electron");
const HEALTH = "inf:app:healthcheck";
const THIS_MAC = "inf:devices:this-mac";
const before = (channel, answer) => {
  if (!answer) return answer;
  if (channel === HEALTH && answer.changes)
    return { ...answer, changes: answer.changes.filter((name) => name !== "main-sessions") };
  if (channel === THIS_MAC && answer.mainSessions) {
    const { mainSessions, ...rest } = answer;
    return rest;
  }
  return answer;
};
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) =>
  handle(
    channel,
    channel.startsWith("inf:main-sessions:")
      ? () => Promise.reject(new Error("This first mate has no main sessions."))
      : channel === HEALTH || channel === THIS_MAC
        ? async (...args) => before(channel, await listener(...args))
        : listener,
  );
app.on("web-contents-created", (_event, contents) => {
  const send = contents.send.bind(contents);
  contents.send = (channel, payload, ...rest) => {
    if (channel === "inf:main-sessions") return;
    send(channel, before(channel, payload), ...rest);
  };
});
`,
  );
  return ["-r", file];
}
