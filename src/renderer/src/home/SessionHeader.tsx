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
import { editSession, openSessionDialog, sessionName, useMainSessions } from "./mainSessions";
import { SessionTokens } from "./SessionTokens";

/**
 * The shown session's head (docs/renderer.md, "The home screen"): its name,
 * its tokens today, what can be done with it, and the repositories it holds.
 * General has no repositories, no menu and no other name.
 */
export function SessionHeader({ session }: { session: MainSessionSummary }) {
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
