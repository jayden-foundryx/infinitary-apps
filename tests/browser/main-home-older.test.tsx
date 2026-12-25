import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { tab, WEBSITE } from "./mainHomeKit";
import { openWindow } from "./window";

/**
 * A window beside a first mate from before the captain's own sessions
 * (docs/main-sessions.md): it lists the conversations that first mate has
 * and offers nothing it could not do.
 */

test("a first mate from before the captain's own sessions offers none", async () => {
  const answers = subscribed(freshHome());
  const bridge = fakeBridge(answers);
  const health = answers["inf:app:healthcheck"];
  if (!health || typeof health === "function") throw new Error("The home answers no health");
  const others = (health.changes ?? []).filter((name) => name !== "own-sessions");
  bridge.answer("inf:app:healthcheck", { ...health, changes: [...others, "main-sessions"] });
  bridge.answer("inf:main-sessions:list", [WEBSITE]);
  bridge.answer("inf:main-sessions:read", { entries: [], hasMore: false });
  bridge.answer("inf:main-sessions:mark-read", { ok: true });
  await page.viewport(1440, 860);
  await openWindow(bridge);

  await expect.element(tab(/website/)).toBeVisible();
  for (const mark of ["[data-home-new]", "[data-home-archived]", "[data-home-tokens]"])
    expect(document.querySelector(mark), mark).toBeNull();
});
