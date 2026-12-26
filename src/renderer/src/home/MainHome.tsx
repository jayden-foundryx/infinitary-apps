import * as m from "@shared/i18n/messages.generated";
import type { CSSProperties, ReactNode } from "react";
import { useCommandKeys } from "../app/keyHints";
import { stackOf } from "../app/stack";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { HomeBoard } from "./HomeBoard";
import { useHomeColumns } from "./homeColumns";
import { shownSession, useMainSessions } from "./mainSessions";
import { SessionHeader } from "./SessionHeader";
import { Sidebar, sessionTabId, TALK_PANEL_ID } from "./Sidebar";
import { Talk } from "./Talk";
import "../app/conversation.css";
import "./home.css";

/** Cards on the stack that this conversation does not hold itself, and the way to them. */
function CardsWaiting({ held }: { held: ReadonlySet<string> }) {
  const keys = useCommandKeys("cards.next");
  const count = useShellStore((s) => stackOf(s).filter((entry) => !held.has(entry.id)).length);
  if (count === 0) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      data-home-cards=""
      style={{ flexShrink: 0 }}
      {...keys}
      onClick={() => useShellStore.getState().openStack()}
    >
      {m.mainSessionCardsWaiting({ count })}
    </Button>
  );
}

/**
 * The desktop home (docs/renderer.md, "The home screen"): the captain's
 * sessions, the shown one's conversation, and the board beside it, or in its
 * place at a press where there is room for one. It stays mounted behind a card opened over it, so the
 * board's page and the reader's place are kept.
 */
export function MainHome({ front, greeting }: { front: boolean; greeting: ReactNode }) {
  const { side, talk: talkBox, board } = useHomeColumns();
  const view = useMainSessions();
  const shown = shownSession(view);
  const boardInstead = board === null && view.boardShown;
  const talk = view.talks[shown.id];
  const held = new Set(
    (talk?.entries ?? []).flatMap((entry) => (entry.type === "card" ? [entry.cardId] : [])),
  );
  const at = (box: { left: number; width: number }): CSSProperties => ({
    // Physical: the columns are measured from the window's left edge.
    left: box.left,
    width: box.width,
  });
  return (
    <div
      className="home"
      data-main-home={front ? "front" : "behind"}
      data-home-alone={board ? undefined : ""}
      inert={!front}
    >
      <nav
        className="home-side"
        data-home-side=""
        data-window-region="column"
        tabIndex={-1}
        aria-label={m.mainSessionSwitcher()}
        style={at(side)}
      >
        <Sidebar shown={shown} />
      </nav>
      <section
        className="home-column"
        data-view-column="conversation"
        data-window-region="column"
        tabIndex={-1}
        style={at(talkBox)}
      >
        <SessionHeader key={shown.id} session={shown} alone={board === null} />
        <div
          id={TALK_PANEL_ID}
          role="tabpanel"
          aria-labelledby={sessionTabId(shown.id)}
          className="home-panel"
        >
          {boardInstead ? (
            <HomeBoard session={shown} />
          ) : (
            <Talk
              key={shown.id}
              session={shown}
              talk={talk}
              away={!front}
              greeting={greeting}
              aside={<CardsWaiting held={held} />}
            />
          )}
        </div>
      </section>
      {board && (
        <div className="home-board-place" style={at(board)}>
          <HomeBoard session={shown} />
        </div>
      )}
    </div>
  );
}
