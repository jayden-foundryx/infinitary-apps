import { useCallback, useEffect, useRef } from "react";
import { usePresence } from "../ambient/presence";
import { onReducedMotionChange, prefersReducedMotion } from "./reducedMotion";

/**
 * Whether a figure's drawing can be seen. Chromium marks the page hidden
 * while the window is minimized, hidden, covered or on another Space; on a
 * locked screen, a sleeping display or a screen saver it marks no window
 * hidden, so the main process's presence reading (src/main/presence.ts)
 * covers those.
 */
function figuresSeen(): boolean {
  return !document.hidden && !usePresence.getState().away;
}

/** Hears each change of a fact `figuresSeen` reads; returns the unsubscribe. */
function onFiguresSeenChange(listener: () => void): () => void {
  document.addEventListener("visibilitychange", listener);
  const unbindPresence = usePresence.subscribe((now, before) => {
    if (now.away !== before.away) listener();
  });
  return () => {
    document.removeEventListener("visibilitychange", listener);
    unbindPresence();
  };
}

/**
 * Drives a canvas animation loop that runs only while its drawing can be
 * seen, and collapses to a single static frame under prefers-reduced-motion.
 * Each running frame calls `frame(now, true, resumed)`, `resumed` true on
 * the first frame after the loop stood unseen. The returned `step` asks for
 * one `frame(now, false, false)` soon, only while the loop is stopped
 * because nothing can be seen: such a frame keeps something other than the
 * picture current, such as a label. The loop steps once whenever it finds
 * itself unseen. The preference is read through ./reducedMotion so a review
 * page can simulate it.
 */
export function useAnimationLoop(
  frame: (now: number, paint: boolean, resumed: boolean) => void,
  resetKey: unknown,
): () => void {
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const loop = useRef({ running: false, mounted: false, stepQueued: false, stood: false });

  const step = useCallback(() => {
    const state = loop.current;
    if (state.running || state.stepQueued) return;
    state.stepQueued = true;
    // Several facts changing together are one step.
    queueMicrotask(() => {
      state.stepQueued = false;
      if (state.mounted && !state.running) frameRef.current(performance.now(), false, false);
    });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey is the caller's redraw input
  useEffect(() => {
    const state = loop.current;
    state.mounted = true;
    let raf = 0;

    const tick = (now: number) => {
      const resumed = state.stood;
      state.stood = false;
      frameRef.current(now, true, resumed);
      if (state.running && !prefersReducedMotion()) {
        raf = requestAnimationFrame(tick);
      }
    };

    const start = () => {
      if (state.running) return;
      state.running = true;
      raf = requestAnimationFrame(tick);
    };

    const stop = () => {
      state.running = false;
      cancelAnimationFrame(raf);
    };

    // Shown again after a stop, the loop draws a fresh frame, so a
    // reduced-motion still comes back current too.
    const follow = () => {
      if (figuresSeen()) start();
      else {
        // Only standing unseen makes the next frame a resumed one: a
        // restart for a new resetKey or a motion toggle is not a gap.
        state.stood = true;
        stop();
        step();
      }
    };

    // A reduced-motion toggle repaints one fresh static frame; turning it off
    // resumes the loop.
    const onMotionChange = () => {
      stop();
      follow();
    };

    const unbindSeen = onFiguresSeenChange(follow);
    const unbindMotion = onReducedMotionChange(onMotionChange);
    follow();

    return () => {
      stop();
      state.mounted = false;
      unbindSeen();
      unbindMotion();
    };
  }, [resetKey]);

  return step;
}
