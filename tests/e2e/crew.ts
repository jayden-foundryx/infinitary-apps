import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Returns once the home is on screen and the first mate is in no turn. The
 * stage says so (`data-first-mate`, src/renderer/src/app/HomeScreen.tsx)
 * while a card covers it too.
 */
export async function waitForFirstmateIdle(page: Page, timeout = 30_000): Promise<void> {
  await expect(page.locator("[data-first-mate]")).toHaveAttribute("data-first-mate", "idle", {
    timeout,
  });
}

/** After the paint that follows the last input. */
export function nextFrame(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}
