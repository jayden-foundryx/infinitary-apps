import * as m from "@shared/i18n/messages.generated";
import type { MainSessionSummary } from "@shared/mainSession";
import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { useCommandKeys } from "../app/keyHints";
import { MateMark } from "../app/LastTurn";
import { stackOf } from "../app/stack";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { focusWithRing } from "../design/focus";
import { HomeBoard } from "./HomeBoard";
import { useHomeColumns } from "./homeColumns";
import { chooseSession, sessionName, shownSession, useMainSessions } from "./mainSessions";
import { Talk } from "./Talk";
import "../app/conversation.css";
import "./home.css";

const PANEL_ID = "home-conversation";
const tabId = (id: string) => `home-session-${id}`;

/** What a session is doing, in words for a screen reader beside its mark. */
function StateWords({ session }: { session: MainSessionSummary }) {
  const words = [
    session.state === "working"
      ? m.mainSessionWorking()
      : session.state === "paused"
        ? m.mainSessionPaused()
        : null,
    session.unread > 0 ? m.uiCardStackNew({ count: session.unread }) : null,
  ].filter((word) => word !== null);
  return words.length > 0 ? <span className="home-said">{words.join(", ")}</span> : null;
}

/**
 * The project switcher: one conversation a tab, the general one first, with
 * a mark while its session works or is paused and a count of what arrived
 * unread. One Tab stop; ← → Home and End move and show, as every strip of
 * tabs here does (design skill `components/core/TabStrip`).
 */
function Switcher({ sessions, shown }: { sessions: readonly MainSessionSummary[]; shown: string }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector(`[data-home-session="${CSS.escape(shown)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shown]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const at = sessions.findIndex((session) => session.id === shown);
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const to =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? sessions.length - 1
          : step !== 0
            ? (at + (rtl ? -step : step) + sessions.length) % sessions.length
            : null;
    const next = to === null ? undefined : sessions[to];
    if (!next) return;
    event.preventDefault();
    chooseSession(next.id);
    const tab = list.current?.querySelector<HTMLElement>(
      `[data-home-session="${CSS.escape(next.id)}"]`,
    );
    if (tab) focusWithRing(tab);
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={m.mainSessionSwitcher()}
      className="home-switcher"
      onKeyDown={onKeyDown}
    >
      {sessions.map((session) => (
        <button
          key={session.id}
          id={tabId(session.id)}
          type="button"
          role="tab"
          aria-selected={session.id === shown}
          aria-controls={PANEL_ID}
          tabIndex={session.id === shown ? 0 : -1}
          className="home-session"
          data-home-session={session.id}
          data-state={session.state}
          onClick={() => chooseSession(session.id)}
        >
          {session.state === "working" && <MateMark working />}
          {session.state === "paused" && (
            <span className="home-session-paused" aria-hidden="true" />
          )}
          <span className="home-session-name">{sessionName(session)}</span>
          {session.unread > 0 && (
            <span className="home-session-unread" aria-hidden="true">
              {session.unread}
            </span>
          )}
          <StateWords session={session} />
        </button>
      ))}
    </div>
  );
}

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
 * The desktop home (docs/renderer.md, "The home screen"): the shown
 * project's conversation with its main session, and the board of every task
 * beside it where there is room. It stays mounted behind a card opened over
 * it, so the board's page and the reader's place are kept.
 */
export function MainHome({ front, greeting }: { front: boolean; greeting: ReactNode }) {
  const { talk: talkBox, board } = useHomeColumns();
  const view = useMainSessions();
  const shown = shownSession(view);
  const sessions = view.sessions.some((session) => session.id === shown.id)
    ? view.sessions
    : [shown, ...view.sessions];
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
    <div className="home" data-main-home={front ? "front" : "behind"} inert={!front}>
      <section
        className="home-column"
        data-view-column="conversation"
        data-window-region="column"
        tabIndex={-1}
        style={at(talkBox)}
      >
        <header className="home-head">
          <Switcher sessions={sessions} shown={shown.id} />
          <CardsWaiting held={held} />
        </header>
        <div id={PANEL_ID} role="tabpanel" aria-labelledby={tabId(shown.id)} className="home-panel">
          <Talk key={shown.id} session={shown} talk={talk} away={!front} greeting={greeting} />
        </div>
      </section>
      {board && (
        <div className="home-board-place" style={at(board)}>
          <HomeBoard />
        </div>
      )}
    </div>
  );
}
