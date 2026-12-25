import type { FirstmateEmote } from "./machine";
import { characterRequested } from "./requests";

// Side channel from the store's event stream to the character, as a module
// ref rather than Zustand state (the liveVoiceLevel pattern): fleet moments
// request an emote here and the character drains the queue on its next
// animation frame, so no React re-render rides on a purely visual reaction.

const pending: FirstmateEmote[] = [];
let noticePending = false;

/** A moment the ambient music answers (../ambient/ambient.ts): a notice pulse, or a celebrate emote. */
export type CharacterCue = "notice" | "celebrate";
const cueListeners = new Set<(cue: CharacterCue) => void>();

/** Hears each notice pulse and celebrate emote as it is requested. Returns the unsubscribe. */
export function onCharacterCue(listener: (cue: CharacterCue) => void): () => void {
  cueListeners.add(listener);
  return () => {
    cueListeners.delete(listener);
  };
}

function cue(moment: CharacterCue): void {
  for (const listener of cueListeners) listener(moment);
}

/**
 * Queue an emote request for the character (dropped if it piles up, and
 * once is enough: the same emote already waiting is not queued twice - a
 * crewmate's failed turn and its task's failure are one confusion).
 */
export function requestCharacterEmote(emote: FirstmateEmote): void {
  if (emote === "celebrate") cue("celebrate");
  if (pending.length >= 4 || pending.includes(emote)) return;
  pending.push(emote);
  characterRequested();
}

export function takeCharacterEmote(): FirstmateEmote | undefined {
  return pending.shift();
}

/**
 * A card landed on the stack unseen: the character gives one "new card"
 * pulse. Not an emote - it changes no machine state, cuts nothing short,
 * and overlays whatever the character is doing - so it rides its own flag
 * on this channel. Several cards before the next frame are one pulse.
 */
export function requestCharacterNotice(): void {
  noticePending = true;
  cue("notice");
  characterRequested();
}

export function takeCharacterNotice(): boolean {
  const requested = noticePending;
  noticePending = false;
  return requested;
}
