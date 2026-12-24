import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { enterCard } from "../app/regions";
import { type PanelCardEntry, panelCardTitle } from "../app/stack";
import { useShellStore } from "../app/store";
import { pluginHost } from "../plugins/host";

/** The Tasks panel's own board card (docs/task-board.md), which the home hosts as it stands. */
export const BOARD_PANEL = "now";
export const BOARD_CARD = "board";

function boardCard(): PanelCardEntry | null {
  const declared = pluginHost.sidePanels.get(BOARD_PANEL)?.cards?.[BOARD_CARD];
  if (!declared) return null;
  return {
    panel: BOARD_PANEL,
    id: BOARD_CARD,
    view: declared.view,
    title: declared.title,
    width: declared.width ?? "wide",
    height: "fill",
    data: declared.data ?? null,
    revision: 1,
    kept: null,
    aim: null,
  };
}

const noop = () => {};

/**
 * The board of every task beside the conversation: the Tasks panel's card,
 * drawn where its panel runs, with no second copy of its columns here. The
 * board's own command and header button bring the keyboard to it.
 */
export function HomeBoard() {
  const theme = useShellStore((s) => s.theme);
  const board = useShellStore((s) => s.homeBoard);
  const panels = useSyncExternalStore(
    pluginHost.sidePanels.subscribe,
    pluginHost.sidePanels.list,
    pluginHost.sidePanels.list,
  );
  const Body = panels.find((panel) => panel.id === BOARD_PANEL)?.CardBody;
  const there = Body !== undefined;
  useEffect(() => {
    if (!there) return;
    const card = boardCard();
    if (!card) return;
    useShellStore.getState().setHomeBoard({ card, focus: 0 });
    return () => useShellStore.getState().setHomeBoard(null);
  }, [there]);

  const root = useRef<HTMLElement>(null);
  const asked = board?.focus ?? 0;
  useEffect(() => {
    if (asked > 0 && root.current) enterCard(root.current);
  }, [asked]);
  const leave = useCallback(() => useShellStore.getState().focusMainMessage(), []);

  return (
    <section
      ref={root}
      className="home-board"
      data-home-board=""
      data-window-region="card"
      tabIndex={-1}
      aria-label={board ? panelCardTitle(board.card) : undefined}
    >
      {Body && board ? (
        <Body card={board.card} theme={theme} onDrawn={noop} onEscape={leave} />
      ) : null}
    </section>
  );
}
