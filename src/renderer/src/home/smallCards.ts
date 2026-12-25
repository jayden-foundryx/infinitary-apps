import type { MainSessionEntry } from "@shared/mainSession";

/** Cards that came one after another are drawn whole up to this many; of more, the rest are lines. */
const WHOLE_CARDS = 3;

/**
 * The entries whose card is one line: every card but the newest few of a
 * long run, as when a rule raises many at once, and an earlier entry of a
 * card that came again.
 */
export function smallCards(entries: readonly MainSessionEntry[]): ReadonlySet<string> {
  const small = new Set<string>();
  const seen = new Set<string>();
  let run = 0;
  for (const entry of [...entries].reverse()) {
    if (entry.type !== "card") {
      run = 0;
      continue;
    }
    run += 1;
    if (run > WHOLE_CARDS || seen.has(entry.cardId)) small.add(entry.id);
    seen.add(entry.cardId);
  }
  return small;
}
