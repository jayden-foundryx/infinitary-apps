import * as m from "@shared/i18n/messages.generated";
import { GENERAL_MAIN_SESSION, type MainSessionSummary } from "@shared/mainSession";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { useCommandKeys } from "../app/keyHints";
import { MateMark } from "../app/LastTurn";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { focusWithRing } from "../design/focus";
import {
  chooseSession,
  listedSessions,
  openSessionDialog,
  sessionName,
  showArchived,
  useMainSessions,
} from "./mainSessions";
import { UsageLine } from "./UsageLine";

/** The panel the list's tabs show, and each tab's own id. */
export const TALK_PANEL_ID = "home-conversation";
export const sessionTabId = (id: string) => `home-session-${id}`;

/** What a session is doing and what waits in it, in words beside its marks. */
function stateWords(session: MainSessionSummary): string {
  return [
    session.state === "working"
      ? m.mainSessionWorking()
      : session.state === "paused"
        ? m.mainSessionPaused()
        : null,
    session.waiting ? m.mainSessionNeedsAnswer({ count: session.waiting }) : null,
    session.unread > 0 ? m.uiCardStackNew({ count: session.unread }) : null,
  ]
    .filter((word) => word !== null)
    .join(", ");
}

function repositoryWords(session: MainSessionSummary): string {
  const names = (session.repositories ?? []).map((repository) => repository.name);
  return names.length > 0 ? names.join(", ") : m.mainSessionNoRepos();
}

/** What waits for the captain's answer comes before what they have not read. */
export function Count({ waiting, unread }: { waiting: number; unread: number }) {
  if (waiting === 0 && unread === 0) return null;
  return (
    <span
      className="home-count"
      data-home-count={waiting > 0 ? "waiting" : "unread"}
      aria-hidden="true"
    >
      {waiting || unread}
    </span>
  );
}

function SessionList({
  sessions,
  shown,
  label,
  repositories,
}: {
  sessions: readonly MainSessionSummary[];
  shown: string;
  label: string;
  /** A home from before the captain's own sessions names no repositories. */
  repositories: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const stop = sessions.some((session) => session.id === shown) ? shown : sessions[0]?.id;
  useEffect(() => {
    list.current
      ?.querySelector(`[data-home-session="${CSS.escape(shown)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [shown]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const at = sessions.findIndex((session) => session.id === stop);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const to =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? sessions.length - 1
          : step !== 0
            ? (at + step + sessions.length) % sessions.length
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
      aria-orientation="vertical"
      aria-label={label}
      className="home-sessions"
      onKeyDown={onKeyDown}
    >
      {sessions.map((session) => {
        const said = stateWords(session);
        return (
          <button
            key={session.id}
            id={sessionTabId(session.id)}
            type="button"
            role="tab"
            aria-selected={session.id === shown}
            aria-controls={TALK_PANEL_ID}
            tabIndex={session.id === stop ? 0 : -1}
            className="home-session"
            data-home-session={session.id}
            data-state={session.state}
            onClick={() => chooseSession(session.id)}
          >
            <span className="home-session-line">
              {session.state === "working" && <MateMark working />}
              {session.state === "paused" && (
                <span className="home-session-paused" aria-hidden="true" />
              )}
              <span className="home-session-name">{sessionName(session)}</span>
              <Count waiting={session.waiting ?? 0} unread={session.unread} />
            </span>
            {repositories && <span className="home-session-repos">{repositoryWords(session)}</span>}
            {said && <span className="home-said">{said}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The home's left column (docs/renderer.md, "The home screen"): New session,
 * every session with its repositories and what waits in it, then the archived
 * ones, Settings and what is left of the captain's usage. The list is one Tab
 * stop; ↑ ↓ Home and End move and show.
 */
export function Sidebar({ shown }: { shown: MainSessionSummary }) {
  const view = useMainSessions();
  const settingsKeys = useCommandKeys("settings.open");
  const newKeys = useCommandKeys("main-sessions.new");
  const setView = useShellStore((s) => s.setView);
  const { archivedShown, own } = view;
  const known = view.sessions.some((session) => session.id === shown.id)
    ? view.sessions
    : [shown, ...view.sessions];
  const sessions = listedSessions(known, archivedShown);
  const archived = listedSessions(known, true);
  const archivedWaiting = archived.reduce((sum, session) => sum + (session.waiting ?? 0), 0);
  const label = archivedShown ? m.mainSessionArchivedList() : m.mainSessionSwitcher();
  return (
    <>
      {own && (
        <Button
          variant={
            sessions.length === 1 && sessions[0]?.id === GENERAL_MAIN_SESSION && !archivedShown
              ? "primary"
              : "secondary"
          }
          data-home-new=""
          aria-keyshortcuts={newKeys["aria-keyshortcuts"]}
          data-key-command={newKeys["data-key-command"]}
          onClick={() => openSessionDialog({ kind: "new" })}
          style={{ justifyContent: "center", fontSize: "var(--text-sm)" }}
        >
          {`+ ${m.mainSessionNew()}`}
        </Button>
      )}
      <h2 className="home-side-label">{label}</h2>
      {sessions.length > 0 ? (
        <SessionList
          key={String(archivedShown)}
          sessions={sessions}
          shown={shown.id}
          label={label}
          repositories={own}
        />
      ) : (
        <p className="home-side-none">{m.mainSessionNoneArchived()}</p>
      )}
      <div className="home-side-foot">
        {own && (
          <button
            type="button"
            className="home-side-row"
            data-home-archived={archivedShown ? "shown" : "hidden"}
            onClick={() => showArchived(!archivedShown)}
          >
            <span>{archivedShown ? m.mainSessionArchivedBack() : m.mainSessionArchivedList()}</span>
            {!archivedShown && archivedWaiting > 0 && (
              <>
                <Count waiting={archivedWaiting} unread={0} />
                <span className="home-said">
                  {m.mainSessionNeedsAnswer({ count: archivedWaiting })}
                </span>
              </>
            )}
          </button>
        )}
        <button
          type="button"
          className="home-side-row"
          data-home-settings=""
          aria-keyshortcuts={settingsKeys["aria-keyshortcuts"]}
          data-key-command={settingsKeys["data-key-command"]}
          onClick={() => setView("settings")}
        >
          {m.shellTopBarSettings()}
        </button>
        <UsageLine />
      </div>
    </>
  );
}
