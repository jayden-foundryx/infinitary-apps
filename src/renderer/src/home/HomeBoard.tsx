import type { MainSessionSummary } from "@shared/mainSession";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { enterCard } from "../app/regions";
import { type PanelCardEntry, panelCardTitle } from "../app/stack";
import { useShellStore } from "../app/store";
import { pluginHost } from "../plugins/host";
import { useMainSessions } from "./mainSessions";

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
 * The tasks the shown session's handovers made, for the board's This session
 * (docs/task-board.md, "Beside a conversation"): null until read, and on a
 * home that cannot say, where the board shows every task alone.
 */
function useSessionTasks(session: MainSessionSummary): readonly string[] | null {
  const own = useMainSessions((s) => s.own);
  const entries = useMainSessions((s) => s.talks[session.id]?.entries);
  // Read again whenever the crew made or closed a task of one of its handovers.
  const made = (entries ?? [])
    .flatMap((entry) => (entry.type === "handover" ? entry.taskIds : []))
    .join(",");
  const [read, setRead] = useState<{ id: string; tasks: readonly string[] } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `made` and `running` are the reasons to read again
  useEffect(() => {
    if (!own) return;
    let live = true;
    window.infinitary.mainSessions.tasks(session.id).then(
      (tasks) => {
        if (live) setRead({ id: session.id, tasks });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [own, session.id, session.running, made]);
  return own && read?.id === session.id ? read.tasks : null;
}

/**
 * The board of every task beside the conversation: the Tasks panel's card,
 * drawn where its panel runs, with no second copy of its columns here. The
 * board's own command and header button bring the keyboard to it.
 */
export function HomeBoard({ session }: { session: MainSessionSummary }) {
  const theme = useShellStore((s) => s.theme);
  const board = useShellStore((s) => s.homeBoard);
  const panels = useSyncExternalStore(
    pluginHost.sidePanels.subscribe,
    pluginHost.sidePanels.list,
    pluginHost.sidePanels.list,
  );
  const own = useMainSessions((s) => s.own);
  const tasks = useSessionTasks(session);
  const Body = panels.find((panel) => panel.id === BOARD_PANEL)?.CardBody;
  const there = Body !== undefined;
  useEffect(() => {
    if (!there) return;
    const card = boardCard();
    if (!card) return;
    useShellStore.getState().setHomeBoard({ card, focus: 0 });
    return () => useShellStore.getState().setHomeBoard(null);
  }, [there]);

  // The board's own page reads which session it stands beside from its card's data.
  const card = useMemo(
    () =>
      board
        ? {
            ...board.card,
            data: {
              ...(board.card.data as object | null),
              ...(own ? { beside: { session: session.id, tasks: tasks ? [...tasks] : null } } : {}),
            },
          }
        : null,
    [board, own, session.id, tasks],
  );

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
      {Body && card ? <Body card={card} theme={theme} onDrawn={noop} onEscape={leave} /> : null}
    </section>
  );
}
