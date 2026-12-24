import { showsStageGreeting } from "@shared/firstRun";
import { memo, useCallback, useRef, useState } from "react";
import { MainHome } from "../home/MainHome";
import { FirstRunGate } from "./FirstRunGate";
import { useCardUp } from "./LastTurn";
import { StageGreeting } from "./StageGreeting";
import { hasHome, stackOf } from "./stack";
import { CardLayer } from "./stage/CardLayer";
import { useShellStore } from "./store";
import { useListening } from "./useListening";

/**
 * Stage layer: the main sessions' home, cards, the first-launch gate, and
 * the screen label. Lives in the inset stage. The home stands under the
 * cards (../home/MainHome.tsx); a home from before main sessions has none,
 * and its stage is the cards' alone. The gate mounts while it is open or still dissolving;
 * it never takes the stage from a card (a card is the host's or the
 * Firstmate's word, and outranks the caption).
 */
export const HomeScreen = memo(function HomeScreen() {
  const firstRun = useShellStore((s) => s.firstRun);
  const gateOpen = firstRun?.gateOpen === true;
  const showCards = useCardUp();
  const greetingShown = showsStageGreeting(firstRun, showCards);
  const mainHome = useShellStore(hasHome);
  const busy = useShellStore((s) => s.firstmateBusy);
  // The card layer outlives the stack by the last card's drop (CardLayer's `onEmptied`).
  const [layerUp, setLayerUp] = useState(showCards);
  if (showCards && !layerUp) setLayerUp(true);
  // Going home leaves the stack where it is: no last card drops away.
  const waiting = useShellStore((s) => stackOf(s).length > 0);
  const emptied = useCallback(() => setLayerUp(false), []);
  const listening = useListening();
  const screenLabel = showCards ? "Working" : listening ? "Listening" : "Null state"; // i18n-exempt: not shown, screen name for the design tools
  return (
    <div
      data-screen-label={screenLabel}
      data-first-mate={busy ? "working" : "idle"}
      style={{ position: "absolute", inset: 0, pointerEvents: showCards ? "auto" : "none" }}
    >
      {mainHome && !gateOpen && (
        // The greeting is what the empty conversation says.
        <MainHome front={!showCards} greeting={greetingShown ? <StageGreeting /> : null} />
      )}
      {!showCards && !greetingShown && <GateLayer open={gateOpen} />}
      {greetingShown && !mainHome && <StageGreeting />}
      {(showCards || (layerUp && !(mainHome && waiting))) && <CardLayer onEmptied={emptied} />}
    </div>
  );
});

/** Keeps the gate mounted through its dissolve after it closes. */
function GateLayer({ open }: { open: boolean }) {
  const everOpen = useRef(open);
  if (open) everOpen.current = true;
  return everOpen.current ? <FirstRunGate /> : null;
}
