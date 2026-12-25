import type { MainSessionSummary } from "@shared/mainSession";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { PROJECT, tab, WEBSITE } from "./mainHomeKit";
import { openWindow } from "./window";

/**
 * The sidebar and the shown session's header (docs/renderer.md, "The home
 * screen"), on scripted answers: what each count says, and what the usage line
 * and today's tokens show when something was not read.
 */
const REPOSITORY = { id: PROJECT, name: "website" };
const now = Date.now();
const NEW: MainSessionSummary = {
  ...WEBSITE,
  id: "s-refunds",
  name: "Refunds",
  repositories: [REPOSITORY],
  createdAt: now,
  unread: 3,
  waiting: 1,
};
const OLD: MainSessionSummary = {
  ...WEBSITE,
  id: "s-old",
  name: "Old checkout",
  createdAt: now - 1,
  archivedAt: now,
  unread: 0,
  waiting: 2,
};
const GENERAL: MainSessionSummary = { id: "general", state: "idle", unread: 0, takesCards: true };

const provider = (name: string, left?: number) =>
  ({
    provider: name,
    label: name,
    accountId: name,
    status: "ok",
    stale: false,
    windows: left === undefined ? [] : [{ id: "w", label: "Weekly", percentRemaining: left }],
  }) as unknown as QuotaProviderView;
const quota = (...providers: QuotaProviderView[]) =>
  ({ generatedAt: "", fetchedAt: now, providers }) as unknown as QuotaSnapshotView;

const day = (at: number, chat: number, incomplete?: true) => ({
  day: `2026-12-${String(18 + at)}`,
  chat,
  crew: 0,
  cached: 0,
  ...(incomplete ? { incomplete } : {}),
});

test("the sidebar says what waits and what is left, and archived sessions come back from it", async () => {
  const answers = subscribed(freshHome());
  const bridge = fakeBridge(answers);
  const health = answers["inf:app:healthcheck"];
  if (!health || typeof health === "function") throw new Error("The home answers no health");
  bridge.answer("inf:app:healthcheck", {
    ...health,
    changes: [...(health.changes ?? []), "main-sessions", "own-sessions"],
  });
  bridge.answer("inf:main-sessions:read", { entries: [], hasMore: false });
  bridge.answer("inf:main-sessions:mark-read", { ok: true });
  bridge.answer("inf:main-sessions:tasks", []);
  bridge.answer("inf:main-sessions:list", [NEW, OLD, GENERAL]);
  bridge.answer(
    "inf:quota:snapshot",
    quota(provider("one", 80), provider("two", 12), provider("three"), provider("four", 40)),
  );
  bridge.answer("inf:main-sessions:usage", {
    days: [0, 1, 2, 3, 4, 5, 6].map((at) =>
      day(at, at === 6 ? 1_240_000 : 0, at === 6 || undefined),
    ),
  });
  bridge.answer("inf:main-sessions:edit", ({ id }: { id: string }) => {
    const { archivedAt: _gone, ...open } = OLD;
    return { ok: true, session: { ...open, id } };
  });
  await page.viewport(1440, 860);
  await openWindow(bridge);

  // Section: an answer it waits for is said before what is unread, in words too.
  await expect.element(tab(/Refunds.*website.*1 needs your answer/)).toBeVisible();
  await expect.poll(() => document.querySelectorAll("[data-home-session]").length).toBe(2);

  // Section: the two lowest providers, the rest as a count, and low said in words.
  const usage = () => document.querySelector("[data-home-usage]");
  await expect
    .poll(() => [...document.querySelectorAll("[data-home-left]")].map((each) => each.textContent))
    .toEqual(["two12%", "four40%"]);
  expect(usage()?.textContent).toContain("+2");
  expect(usage()?.getAttribute("aria-label")).toContain("two 12% left, running low");
  expect(usage()?.getAttribute("aria-label")).toContain("three not read");

  // Section: the details stand over everything, opaque, with every bar in one column and its figure's color.
  (usage() as HTMLElement).focus();
  await userEvent.hover(page.getByRole("button", { name: /^Usage left/ }));
  const details = () => document.querySelector("[data-home-left-details]");
  await expect.poll(() => details()?.querySelectorAll("[data-home-left-window]").length).toBe(3);
  const shownDetails = details() as HTMLElement;
  expect(shownDetails.parentElement).toBe(document.body);
  expect(getComputedStyle(shownDetails).backgroundColor).toMatch(/^rgb\(/);
  const bars = [...shownDetails.querySelectorAll<HTMLElement>(".home-left-bar")];
  expect(new Set(bars.map((bar) => bar.getBoundingClientRect().left)).size).toBe(1);
  const toneOf = (bar: HTMLElement) => ({
    bar: getComputedStyle(bar.firstElementChild as Element).backgroundColor,
    figure: getComputedStyle(bar.nextElementSibling as Element).color,
  });
  const low = toneOf(bars[0] as HTMLElement);
  expect(low.bar).toBe(low.figure);
  await userEvent.unhover(page.getByRole("button", { name: /^Usage left/ }));

  // Section: tokens a provider left out make today at least that much, and the panel says so.
  await userEvent.click(tab(/Refunds/));
  await userEvent.click(page.getByRole("button", { name: "Today 1.2M+ tokens" }));
  await expect.element(page.getByText(/so the total is incomplete/).last()).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector("[data-home-tokens-panel]")).toBeNull();

  // Section: Archived sessions counts what waits in them, and brings one back.
  await userEvent.click(
    page.getByRole("button", { name: /Archived sessions.*2 need your answer/ }),
  );
  await userEvent.click(tab(/Old checkout/));
  await expect.element(page.getByText(/^This session is archived\. Everything/)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Bring back", exact: true }));
  await expect.poll(() => bridge.requests("inf:main-sessions:edit").length).toBe(1);
  expect(bridge.requests("inf:main-sessions:edit")[0]).toEqual([{ id: OLD.id, archived: false }]);

  // Section: what is not read shows a dash, never a number.
  bridge.push("inf:quota", quota(provider("three")));
  await expect
    .poll(() => document.querySelector('[data-home-left="three"]')?.textContent)
    .toBe("three–");
});
