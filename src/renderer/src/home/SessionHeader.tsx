import * as m from "@shared/i18n/messages.generated";
import {
  GENERAL_MAIN_SESSION,
  MAIN_SESSION_NAME_MAX,
  type MainSessionEdit,
  type MainSessionSummary,
} from "@shared/mainSession";
import { useEffect, useRef, useState } from "react";
import { Button } from "../design/core/Button";
import { Input } from "../design/core/Input";
import { RowMenu, type RowMenuItem } from "../design/core/RowMenu";
import {
  editSession,
  listedSessions,
  openSessionDialog,
  sessionName,
  showBoardAlone,
  useMainSessions,
} from "./mainSessions";
import { SessionTokens } from "./SessionTokens";
import { Count } from "./Sidebar";

/**
 * Chat or Board, where the window has room for one of them. What waits for an
 * answer is counted on the one that is not on screen: this session's on Chat,
 * every session's on Board.
 */
function ViewSwitch({ session }: { session: MainSessionSummary }) {
  const boardShown = useMainSessions((s) => s.boardShown);
  const everywhere = useMainSessions((s) =>
    listedSessions(s.sessions).reduce((sum, each) => sum + (each.waiting ?? 0), 0),
  );
  const views = [
    { id: "chat", label: m.mainSessionViewChat(), board: false, waits: session.waiting ?? 0 },
    { id: "board", label: m.mainSessionViewBoard(), board: true, waits: everywhere },
  ];
  return (
    <fieldset className="home-views" aria-label={m.mainSessionViews()}>
      {views.map(({ id, label, board, waits }) => {
        const waiting = board === boardShown ? 0 : waits;
        return (
          <button
            key={id}
            type="button"
            data-home-view={id}
            aria-pressed={board === boardShown}
            aria-label={
              waiting > 0 ? `${label}, ${m.mainSessionNeedsAnswer({ count: waiting })}` : undefined
            }
            onClick={() => showBoardAlone(board)}
          >
            {label}
            <Count waiting={waiting} unread={0} />
          </button>
        );
      })}
    </fieldset>
  );
}

/**
 * The shown session's head (docs/renderer.md, "The home screen"): its name,
 * its tokens today, what can be done with it, and the repositories it holds.
 * General has no repositories, no menu and no other name.
 */
export function SessionHeader({
  session,
  alone,
}: {
  session: MainSessionSummary;
  /** The window has room for the conversation or the board, not both. */
  alone: boolean;
}) {
  const own = useMainSessions((s) => s.own);
  const [naming, setNaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const editable = own && session.id !== GENERAL_MAIN_SESSION;
  const archived = session.archivedAt !== undefined;
  const renames = naming !== null;
  useEffect(() => {
    if (renames) field.current?.select();
  }, [renames]);
  const edit = async (change: Omit<MainSessionEdit, "id">) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await editSession({ id: session.id, ...change });
    setBusy(false);
    if (!result.ok) setError(result.text);
    else setNaming(null);
  };
  const repositories = () => openSessionDialog({ kind: "repositories", id: session.id });
  const items: RowMenuItem[] = [
    { id: "rename", label: m.mainSessionRename(), onSelect: () => setNaming(sessionName(session)) },
    { id: "repositories", label: m.mainSessionChangeRepos(), onSelect: repositories },
    archived
      ? {
          id: "bring-back",
          label: m.mainSessionBringBack(),
          onSelect: () => void edit({ archived: false }),
        }
      : {
          id: "archive",
          label: m.mainSessionArchive(),
          detail: m.mainSessionArchiveAbout(),
          onSelect: () => void edit({ archived: true }),
        },
  ];
  return (
    <header className="home-head" data-home-head={session.id}>
      <div className="home-head-line">
        {renames ? (
          <form
            className="home-rename"
            onSubmit={(event) => {
              event.preventDefault();
              if (naming.trim()) void edit({ name: naming.trim() });
            }}
          >
            <Input
              ref={field}
              value={naming}
              maxLength={MAIN_SESSION_NAME_MAX}
              aria-label={m.mainSessionName()}
              onChange={(event) => setNaming(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                setNaming(null);
              }}
            />
            <Button type="submit" variant="primary" size="sm" disabled={busy || !naming.trim()}>
              {m.mainSessionSave()}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setNaming(null)}>
              {m.dialogCancel()}
            </Button>
          </form>
        ) : (
          <h1 className="home-title">{sessionName(session)}</h1>
        )}
        {alone && !renames && <ViewSwitch session={session} />}
        {own && !renames && <SessionTokens key={session.id} session={session} />}
        {editable && !renames && (
          <span data-home-menu="">
            <RowMenu label={m.mainSessionActions()} items={items} />
          </span>
        )}
      </div>
      {editable && (
        <ul className="home-repos" aria-label={m.mainSessionRepos()}>
          {(session.repositories ?? []).map((repository) => (
            <li key={repository.id} className="home-repo" data-home-repo={repository.name}>
              {repository.name}
            </li>
          ))}
          {!archived && (
            <li>
              <button
                type="button"
                className="home-repo home-repo-add"
                data-home-add-repo=""
                onClick={repositories}
              >
                {`+ ${m.mainSessionAddRepo()}`}
              </button>
            </li>
          )}
        </ul>
      )}
      {archived && (
        <p className="home-archived" role="status">
          <span>
            {m.mainSessionArchivedSaid()}
            {session.running ? ` ${m.mainSessionArchivedRunning({ count: session.running })}` : ""}
          </span>
          <Button
            variant="secondary"
            size="sm"
            data-home-bring-back=""
            disabled={busy}
            onClick={() => void edit({ archived: false })}
          >
            {m.mainSessionBringBack()}
          </Button>
        </p>
      )}
      {error && (
        <p className="home-error" role="alert">
          {error}
        </p>
      )}
    </header>
  );
}
