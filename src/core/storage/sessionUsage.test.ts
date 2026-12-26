import { afterEach, expect, it } from "vitest";
import { type AppDatabase, openInMemoryDatabase } from "./db";
import { UsageStore } from "./usageStore";

/** A session's tokens by day (docs/usage.md, "A session's tokens"). */
const NOW = new Date(2026, 5, 10, 15).getTime();
const CHAT = "main-session-one";

let db: AppDatabase;
afterEach(() => db.close());

it("adds up the chat and its crew on each of the last seven local days, cached reads apart", () => {
  db = openInMemoryDatabase();
  const store = new UsageStore(db);
  const record = (taskId: string, daysAgo: number, usage: Record<string, number>) =>
    store.record({
      taskId,
      accountId: "a",
      model: { provider: "p", id: "m" },
      at: new Date(2026, 5, 10 - daysAgo, 9).getTime(),
      usage,
    });
  record(CHAT, 0, { input: 100, output: 20, cacheRead: 5000, cacheWrite: 7 });
  record("task-a", 0, { input: 300, output: 40, cacheRead: 600, cacheWrite: 0 });
  record("task-a", 6, { input: 11, output: 1 });
  record("task-a", 7, { input: 999, output: 999 });
  record("task-b", 0, { input: 999, output: 999 });
  record("firstmate", 0, { input: 999, output: 999 });
  // A provider that leaves its output out.
  record(CHAT, 1, { input: 50 });
  const { days } = store.sessionDays(CHAT, ["task-a"], NOW);
  expect(days.map((each) => each.day)).toEqual([
    "2026-06-04",
    "2026-06-05",
    "2026-06-06",
    "2026-06-07",
    "2026-06-08",
    "2026-06-09",
    "2026-06-10",
  ]);
  expect(days[0]).toEqual({ day: "2026-06-04", chat: 0, crew: 12, cached: 0 });
  expect(days[1]).toEqual({ day: "2026-06-05", chat: 0, crew: 0, cached: 0 });
  expect(days[5]).toEqual({ day: "2026-06-09", chat: 50, crew: 0, cached: 0, incomplete: true });
  expect(days[6]).toEqual({ day: "2026-06-10", chat: 127, crew: 340, cached: 5600 });
});
