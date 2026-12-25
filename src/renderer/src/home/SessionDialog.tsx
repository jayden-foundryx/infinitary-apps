import * as m from "@shared/i18n/messages.generated";
import {
  MAIN_SESSION_NAME_MAX,
  MAIN_SESSION_REPOSITORIES_MAX,
  type MainSessionSummary,
} from "@shared/mainSession";
import type { RepoView } from "@shared/repos";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../design/core/Button";
import { Input } from "../design/core/Input";
import { useModalKeys } from "../design/core/modalKeys";
import { focusWithRing } from "../design/focus";
import { FolderRepositories } from "./FolderRepositories";
import {
  closeSessionDialog,
  createSession,
  editSession,
  type SessionDialogAsk,
  sessionName,
  useMainSessions,
} from "./mainSessions";
import "./sessionDialog.css";

/** One row a dialog here ticks: a repository in the app, or one found in a folder. */
export type PickRow = {
  id: string;
  name: string;
  path: string;
  /** Said in place of its path when it cannot be ticked. */
  fixed?: string;
};

/** A path as a person says it, from a home folder's `~`; the row's title keeps it whole. */
export function shortPath(path: string): string {
  return path.replace(/^(?:\/(?:Users|home)\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[/\\])/, "~");
}

/**
 * A list of repositories to tick: one Tab stop, ↑ ↓ Home and End move and
 * Space ticks (docs/keyboard.md, "Lists and Settings").
 */
export function PickList({
  rows,
  picked,
  onToggle,
  label,
  empty,
}: {
  rows: readonly PickRow[];
  picked: ReadonlySet<string>;
  onToggle: (id: string) => void;
  label: string;
  empty: ReactNode;
}) {
  const [at, setAt] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const stop = rows.some((row) => row.id === at) ? at : (rows[0]?.id ?? null);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const from = rows.findIndex((row) => row.id === stop);
    const to =
      event.key === "ArrowDown"
        ? from + 1
        : event.key === "ArrowUp"
          ? from - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? rows.length - 1
              : null;
    if (to === null) return;
    event.preventDefault();
    const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
    const box = [...(list.current?.querySelectorAll<HTMLElement>("input") ?? [])].find(
      (input) => input.dataset.pick === next?.id,
    );
    if (box) focusWithRing(box);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot scroll as this list does
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the boxes inside
    <div ref={list} role="group" aria-label={label} className="pick-list" onKeyDown={onKeyDown}>
      {rows.length === 0 ? <p className="pick-empty">{empty}</p> : null}
      {rows.map((row) => (
        <label
          key={row.id}
          className="pick-row"
          data-pick-row={row.name}
          data-picked={picked.has(row.id) ? "" : undefined}
        >
          <input
            type="checkbox"
            data-pick={row.id}
            checked={row.fixed !== undefined || picked.has(row.id)}
            aria-disabled={row.fixed !== undefined}
            tabIndex={row.id === stop ? 0 : -1}
            onFocus={() => setAt(row.id)}
            onChange={() => {
              if (row.fixed === undefined) onToggle(row.id);
            }}
          />
          <span className="pick-name">{row.name}</span>
          <span className="pick-path" title={row.path}>
            {row.fixed ?? shortPath(row.path)}
          </span>
        </label>
      ))}
    </div>
  );
}

/** Every repository in the app, read as the dialog opens and again once some were added. */
function useRepositories() {
  const [repositories, setRepositories] = useState<readonly RepoView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` is the ask to read again
  useEffect(() => {
    let live = true;
    window.infinitary.repos.list().then(
      (read) => {
        if (!live) return;
        setFailed(false);
        // The app's own personal workspace is no repository of the captain's.
        setRepositories(read.filter((repository) => repository.kind !== "personal"));
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [asked]);
  return { repositories, failed, again: () => setAsked((times) => times + 1) };
}

function Dialog({ ask, session }: { ask: SessionDialogAsk; session?: MainSessionSummary }) {
  const root = useRef<HTMLDivElement>(null);
  const ids = useId();
  const start =
    ask.kind === "new"
      ? (ask.repositoryIds ?? [])
      : (session?.repositories ?? []).map((repository) => repository.id);
  const [name, setName] = useState(ask.kind === "new" ? (ask.name ?? "") : "");
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(start));
  const [find, setFind] = useState("");
  const [folder, setFolder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { repositories, failed, again } = useRepositories();
  const leaveFolder = () => {
    setFolder(false);
    requestAnimationFrame(() =>
      root.current?.querySelector<HTMLElement>("[data-session-folder]")?.focus(),
    );
  };
  useModalKeys(root, () => (folder ? leaveFolder() : closeSessionDialog()));
  const words = find.trim().toLowerCase();
  const rows = (repositories ?? [])
    .filter(
      (repository) =>
        !words ||
        repository.name.toLowerCase().includes(words) ||
        repository.path.toLowerCase().includes(words),
    )
    .map(
      (repository): PickRow => ({
        id: repository.id,
        name: repository.name,
        path: repository.path,
      }),
    );
  const toggle = (id: string) =>
    setPicked((held) => {
      const next = new Set(held);
      if (!next.delete(id) && next.size < MAIN_SESSION_REPOSITORIES_MAX) next.add(id);
      return next;
    });
  const named = ask.kind !== "new" || name.trim().length > 0;
  const save = async () => {
    if (!named || busy) return;
    setBusy(true);
    setError(null);
    const repositoryIds = [...picked];
    const result =
      ask.kind === "new"
        ? await createSession({ name: name.trim(), repositoryIds })
        : await editSession({ id: ask.id, repositoryIds });
    setBusy(false);
    if (result.ok) closeSessionDialog();
    else setError(result.text);
  };
  const title =
    ask.kind === "new" ? m.mainSessionNew() : session ? sessionName(session) : m.mainSessionRepos();
  return createPortal(
    <div className="session-veil">
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${ids}-title`}
        className="session-dialog"
        data-session-dialog={ask.kind}
      >
        {folder ? (
          <FolderRepositories
            onBack={leaveFolder}
            onAdded={(added) => {
              setPicked((held) => new Set([...held, ...added]));
              again();
            }}
          />
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <h2 id={`${ids}-title`}>{title}</h2>
            <p className="session-dialog-about">{m.mainSessionNewAbout()}</p>
            {ask.kind === "new" && (
              <>
                <label htmlFor={`${ids}-name`} className="session-dialog-label">
                  {m.mainSessionName()}
                </label>
                <Input
                  id={`${ids}-name`}
                  value={name}
                  maxLength={MAIN_SESSION_NAME_MAX}
                  data-session-name=""
                  onChange={(event) => setName(event.currentTarget.value)}
                />
              </>
            )}
            <p className="session-dialog-label">
              <span>{m.mainSessionRepos()}</span>
              <span className="session-dialog-count" role="status">
                {m.mainSessionReposPicked({ count: picked.size })}
              </span>
            </p>
            <Input
              type="search"
              value={find}
              placeholder={m.mainSessionFindRepo()}
              aria-label={m.mainSessionFindRepo()}
              data-session-find=""
              onChange={(event) => setFind(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                // Enter while finding a repository never starts the session.
                if (event.key === "Enter") event.preventDefault();
                if (event.key !== "ArrowDown") return;
                event.preventDefault();
                const first = root.current?.querySelector<HTMLElement>(".pick-row input");
                if (first) focusWithRing(first);
              }}
            />
            <PickList
              rows={rows}
              picked={picked}
              onToggle={toggle}
              label={m.mainSessionRepos()}
              empty={
                failed
                  ? m.mainSessionReposUnread()
                  : repositories === null
                    ? null
                    : words
                      ? m.mainSessionNoRepoMatches()
                      : m.mainSessionNoReposYet()
              }
            />
            <button
              type="button"
              className="session-dialog-folder"
              data-session-folder=""
              onClick={() => setFolder(true)}
            >
              {`+ ${m.mainSessionAddFromFolder()}`}
            </button>
            {error && (
              <p className="session-dialog-error" role="alert">
                {error}
              </p>
            )}
            <div className="session-dialog-acts">
              <Button variant="secondary" onClick={closeSessionDialog}>
                {m.dialogCancel()}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={!named || busy}
                data-session-start=""
              >
                {ask.kind === "new" ? m.mainSessionStart() : m.mainSessionSave()}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * The dialog that makes a session from a name and the repositories the
 * captain ticks, or changes the ones a session holds (docs/renderer.md, "The
 * home screen"). Escape and Cancel close it having changed nothing.
 */
export function SessionDialog() {
  const ask = useMainSessions((s) => s.dialog);
  const session = useMainSessions((s) =>
    ask?.kind === "repositories" ? s.sessions.find((each) => each.id === ask.id) : undefined,
  );
  if (!ask) return null;
  return (
    <Dialog key={ask.kind === "new" ? "new" : ask.id} ask={ask} {...(session ? { session } : {})} />
  );
}
