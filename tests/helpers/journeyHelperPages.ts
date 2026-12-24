import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { BrowserCommandContext } from "vitest/node";
import type { LayoutProbe, LayoutReading } from "./browserProvided";

/**
 * The journeys' own Playwright helpers, run on a plain page of the browser
 * layer's Chromium, with no Electron and no app (docs/testing.md, "The
 * browser layer"). A helper that takes a Playwright `Page` is checked here
 * on the inputs its own test builds, where a journey launched the whole app
 * only to replace its page (INF-2456, repairing INF-2417's ledger rows for
 * helper tests that launched the app). Each command opens its own page in
 * the test's browser and closes it, so the test's window is left as it was.
 */

async function onPlainPage<T>(
  context: BrowserCommandContext,
  run: (page: Page) => Promise<T>,
): Promise<T> {
  const page = await context.page.context().newPage();
  try {
    return await run(page);
  } finally {
    await page.close();
  }
}

/**
 * Places a surface and a control, each 40 by 40 at (200, 200), then moves
 * the surface to each probe in turn and reads it with the layout helpers of
 * `tests/e2e/layout.ts`: `clearOfLosses` for every probe, and `expectClearOf`
 * only where the losses are none, as a journey asks it of a settled layout.
 */
export async function layoutReadings(
  context: BrowserCommandContext,
  probes: LayoutProbe[],
): Promise<LayoutReading[]> {
  const { clearOfLosses, expectClearOf } = await context.project.import<
    typeof import("../e2e/layout")
  >(join(context.project.config.root, "tests/e2e/layout.ts"));
  return onPlainPage(context, async (page) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.setContent("<!doctype html><body></body>");
    await page.evaluate(() => {
      for (const name of ["surface", "control"]) {
        const element = document.createElement("div");
        element.dataset.layoutProbe = name;
        element.textContent = name;
        element.style.cssText =
          "position:fixed;left:200px;top:200px;width:40px;height:40px;z-index:99999";
        document.body.append(element);
      }
    });
    const surface = page.locator('[data-layout-probe="surface"]');
    const control = page.locator('[data-layout-probe="control"]');
    const readings: LayoutReading[] = [];
    for (const probe of probes) {
      await surface.evaluate(
        (element, at) => {
          (element as HTMLElement).style.left = `${at.left}px`;
          (element as HTMLElement).style.top = `${at.top}px`;
        },
        { left: probe.left, top: probe.top },
      );
      if (probe.controlRemoved) await control.evaluate((element) => element.remove());
      const losses = await clearOfLosses(page, surface, control);
      const accepted =
        losses.length === 0 &&
        (await expectClearOf(page, surface, control).then(
          () => true,
          () => false,
        ));
      readings.push({ losses, accepted });
    }
    return readings;
  });
}
