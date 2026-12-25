import * as m from "@shared/i18n/messages.generated";
import type { FoundRepositories } from "@shared/repos";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { Input } from "../design/core/Input";
import { focusWithRing } from "../design/focus";
import { isView } from "../devices/viewWords";
import { PickList, shortPath } from "./SessionDialog";

const wordsOf = (caught: unknown) => (caught instanceof Error ? caught.message : String(caught));

const newFirst = (found: FoundRepositories["found"]) => [
  ...found.filter((each) => !each.repoId),
  ...found.filter((each) => each.repoId),
];

/**
 * Adding several repositories from one folder (docs/fleet.md, "Adding several
 * from a folder"): the captain picks a folder, ticks what was found under it,
 * and each is added as Settings adds one. One that could not be added says
 * why and stays ticked, beside those that were. A window on another computer
 * names the folder by its path there, since the picker shows this one's.
 */
export function FolderRepositories({
  onBack,
  onAdded,
}: {
  onBack: () => void;
  /** The ids of the repositories now in the app that the captain ticked here. */
  onAdded: (ids: readonly string[]) => void;
}) {
  const thisMac = useShellStore((s) => s.thisMac);
  const there = isView(thisMac) ? thisMac.name : null;
  const [path, setPath] = useState("");
  const [found, setFound] = useState<FoundRepositories | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [state, setState] = useState<"idle" | "looking" | "adding">("idle");
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState<readonly { name: string; why: string }[]>([]);
  const look = useCallback(async (folder: string) => {
    setState("looking");
    setError(null);
    setFailures([]);
    try {
      const read = await window.infinitary.repos.find(folder);
      setFound(read);
      setPicked(new Set());
    } catch (caught) {
      setFound(null);
      setError(wordsOf(caught));
    } finally {
      setState("idle");
    }
  }, []);
  const choose = useCallback(async () => {
    let folder: string | null;
    try {
      folder = await window.infinitary.app.chooseFolder();
    } catch {
      setError(m.settingsProjectsFolderPickerFailed());
      return;
    }
    if (folder) await look(folder);
    else if (!foundNow.current) onBack();
  }, [look, onBack]);
  const foundNow = useRef(false);
  foundNow.current = found !== null;
  // The picker opens with this step; a window on another computer types the path.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || there) return;
    asked.current = true;
    void choose();
  }, [choose, there]);
  // The step the captain came from is gone with its button, so the keyboard stays in the dialog:
  // on the first repository to tick once there is a list, else on what this step starts with.
  const form = useRef<HTMLFormElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new list is the reason to move there
  useEffect(() => {
    const to =
      form.current?.querySelector<HTMLElement>('[data-pick]:not([aria-disabled="true"])') ??
      form.current?.querySelector<HTMLElement>("input:not(:disabled), button:not(:disabled)");
    if (to) focusWithRing(to);
  }, [found]);
  const add = async () => {
    const chosen = (found?.found ?? []).filter((each) => picked.has(each.path));
    if (chosen.length === 0 || state !== "idle") return;
    setState("adding");
    setFailures([]);
    const added = new Map<string, string>();
    const failed: { name: string; why: string }[] = [];
    // One after another: each names itself and takes its task key after the one before it.
    for (const each of chosen) {
      setAdding(each.name);
      try {
        const { repo } = await window.infinitary.repos.setup({ kind: "adopt", path: each.path });
        added.set(each.path, repo.id);
      } catch (caught) {
        failed.push({ name: each.name, why: wordsOf(caught) });
      }
    }
    setState("idle");
    setFailures(failed);
    onAdded([...added.values()]);
    if (failed.length === 0) {
      onBack();
      return;
    }
    setPicked(new Set(chosen.filter((each) => !added.has(each.path)).map((each) => each.path)));
    setFound((held) =>
      held
        ? {
            ...held,
            found: held.found.map((each) => {
              const repoId = added.get(each.path);
              return repoId ? { ...each, repoId } : each;
            }),
          }
        : held,
    );
  };
  return (
    <form
      ref={form}
      data-session-found=""
      onSubmit={(event) => {
        event.preventDefault();
        if (there && !found) void look(path.trim());
        else void add();
      }}
    >
      <h2>
        {found
          ? m.mainSessionFolderTitle({ folder: shortPath(found.folder) })
          : m.mainSessionAddFromFolder()}
      </h2>
      {there && (
        <div className="session-dialog-path">
          <Input
            mono
            value={path}
            aria-label={m.mainSessionFolderPath({ name: there })}
            placeholder={m.mainSessionFolderPath({ name: there })}
            onChange={(event) => setPath(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (path.trim()) void look(path.trim());
            }}
          />
          <Button
            variant="secondary"
            disabled={!path.trim() || state !== "idle"}
            onClick={() => void look(path.trim())}
          >
            {m.mainSessionFolderLook()}
          </Button>
        </div>
      )}
      {found && (
        <PickList
          // What can be added comes before what the app already has.
          rows={newFirst(found.found).map((each) => ({
            id: each.path,
            name: each.name,
            path: each.path,
            ...(each.repoId ? { fixed: m.mainSessionFolderHave() } : {}),
          }))}
          picked={picked}
          onToggle={(id) =>
            setPicked((held) => {
              const next = new Set(held);
              if (!next.delete(id)) next.add(id);
              return next;
            })
          }
          label={m.mainSessionRepos()}
          empty={m.mainSessionFolderNone()}
        />
      )}
      {found?.more && <p className="session-dialog-about">{m.mainSessionFolderMore()}</p>}
      <p className="session-dialog-about" role="status">
        {state === "looking"
          ? m.mainSessionFolderLooking()
          : state === "adding"
            ? m.mainSessionFolderAdding({ name: adding })
            : ""}
      </p>
      {(error || failures.length > 0) && (
        <div className="session-dialog-error" role="alert">
          {error && <p>{error}</p>}
          {failures.map((failure) => (
            <p key={failure.name} data-session-not-added={failure.name}>
              {m.mainSessionFolderFailed(failure)}
            </p>
          ))}
        </div>
      )}
      <div className="session-dialog-acts">
        <Button variant="secondary" disabled={state === "adding"} onClick={onBack}>
          {m.welcomeBack()}
        </Button>
        {!there && (
          <Button variant="secondary" disabled={state !== "idle"} onClick={() => void choose()}>
            {m.mainSessionFolderAnother()}
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={picked.size === 0 || state !== "idle"}
          data-session-add-found=""
        >
          {m.mainSessionFolderAdd({ count: picked.size })}
        </Button>
      </div>
    </form>
  );
}
