import { MAIN_SESSION_USAGE_DAYS, type MainSessionUsage } from "@shared/mainSession";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";

type Row = {
  day: string;
  chat: number;
  crew: number;
  cached: number;
  missing: number;
};

/**
 * A main session's tokens on each of `days` (docs/usage.md, "A session's
 * tokens"), added up from the folded daily totals: the conversation's own
 * lane, and the tasks its handovers made. What was read back from a cache
 * stands apart from both, and a day is incomplete when a record left out
 * its input or its output.
 */
export function sessionDays(
  db: AppDatabase,
  chat: string,
  crew: readonly string[],
  days: readonly string[],
): MainSessionUsage {
  const rows = prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    `SELECT day,
       SUM(CASE WHEN task_id = @chat THEN input + output + cache_write ELSE 0 END) AS chat,
       SUM(CASE WHEN task_id = @chat THEN 0 ELSE input + output + cache_write END) AS crew,
       SUM(cache_read) AS cached,
       SUM(2 * records - reported_input - reported_output) AS missing
     FROM usage_days
     WHERE task_id IN (SELECT @chat UNION SELECT value FROM json_each(@crew)) AND day >= @since
     GROUP BY day`,
  ).all({ chat, crew: JSON.stringify(crew), since: days[0] ?? "" }) as Row[];
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return {
    days: days.slice(-MAIN_SESSION_USAGE_DAYS).map((day) => {
      const row = byDay.get(day);
      return {
        day,
        chat: row?.chat ?? 0,
        crew: row?.crew ?? 0,
        cached: row?.cached ?? 0,
        ...(row && row.missing > 0 ? { incomplete: true as const } : {}),
      };
    }),
  };
}
