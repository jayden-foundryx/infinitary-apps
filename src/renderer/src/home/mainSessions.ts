import { isFeedbackRequest } from "@shared/feedback";
import * as m from "@shared/i18n/messages.generated";
import {
  GENERAL_MAIN_SESSION,
  type MainSessionCardReply,
  type MainSessionCardReplyResult,
  type MainSessionChange,
  type MainSessionCreate,
  type MainSessionEdit,
  type MainSessionEditResult,
  type MainSessionEntry,
  type MainSessionSummary,
} from "@shared/mainSession";
import { create } from "zustand";
import { centerView, homeShown, shownEntry, withoutShown } from "../app/stack";
import { type ShellState, useShellStore } from "../app/store";
import { changesOff, isView, linkCameBack } from "../devices/viewWords";

/**
 * The window's reading of the main sessions (docs/renderer.md, "The home
 * screen"): the list, the shown one and each conversation read so far. The
 * one place that asks `mainSessions`, and the one starter of the store's
 * `homeStage`: a home from before main sessions refuses the list
 * (`src/shared/contract-changes/main-sessions.md`), and the window then
 * keeps the first mate's own conversation and stack as they were.
 */

/** Entries read at a time: the newest on opening, older ones as the reader reaches them. */
export const TALK_PAGE = 60;

export type Talk = {
  /** Oldest first. */
  entries: readonly MainSessionEntry[];
  hasMore: boolean;
  /** `reading` until the newest page is in; `failed` when it could not be read. */
  state: "reading" | "ready" | "failed";
  readingOlder: boolean;
};

export type MainSessionsView = {
  /**
   * `loading` before the first answer, `refused` by a home from before main
   * sessions, `away` while the first mate's computer is out of reach with
   * nothing read yet, `failed` when a home that has them could not answer.
   */
  status: "loading" | "ready" | "refused" | "away" | "failed";
  sessions: readonly MainSessionSummary[];
  /** The one the captain chose, kept for the next launch; null, or one that is gone, is General. */
  chosen: string | null;
  /** This home lets the captain make sessions and choose their repositories. */
  own: boolean;
  /** The sidebar lists the archived ones in place of the others. */
  archivedShown: boolean;
  /** Where a narrow window has no room for both, the board stands in the conversation's place. */
  boardShown: boolean;
  /** The dialog over the window: a new session, filled in or not, or one session's repositories. */
  dialog: SessionDialogAsk | null;
  talks: Readonly<Record<string, Talk>>;
};

export type SessionDialogAsk =
  | ({ kind: "new" } & Partial<MainSessionCreate>)
  | { kind: "repositories"; id: string };

const CHOSEN_KEY = "infinitary.main-session";

function keptChoice(): string | null {
  try {
    return window.localStorage.getItem(CHOSEN_KEY);
  } catch {
    return null;
  }
}

const START: MainSessionsView = {
  status: "loading",
  sessions: [],
  chosen: null,
  own: false,
  archivedShown: false,
  boardShown: false,
  dialog: null,
  talks: {},
};

export const useMainSessions = create<MainSessionsView>(() => START);

const GENERAL: MainSessionSummary = { id: GENERAL_MAIN_SESSION, state: "idle", unread: 0 };

/** The session on screen: the chosen one, else the general one. */
export function shownSession(
  view: Pick<MainSessionsView, "sessions" | "chosen">,
): MainSessionSummary {
  const of = (id: string | null) =>
    id === null ? undefined : view.sessions.find((session) => session.id === id);
  return of(view.chosen) ?? of(GENERAL_MAIN_SESSION) ?? GENERAL;
}

/** The sessions as the sidebar lists them: the newest first and General last, or the archived ones. */
export function listedSessions(
  sessions: readonly MainSessionSummary[],
  archived = false,
): readonly MainSessionSummary[] {
  const last = (session: MainSessionSummary) => Number(session.id === GENERAL_MAIN_SESSION);
  const at = (session: MainSessionSummary) =>
    (archived ? session.archivedAt : session.createdAt) ?? 0;
  return sessions
    .filter((session) => (session.archivedAt !== undefined) === archived)
    .sort((a, b) => last(a) - last(b) || at(b) - at(a));
}

/** `entries` with each of `changed` in place of the one with its id, or at its time's place. */
export function withEntries(
  entries: readonly MainSessionEntry[],
  changed: readonly MainSessionEntry[],
): MainSessionEntry[] {
  const next = [...entries];
  for (const entry of changed) {
    const at = next.findIndex((held) => held.id === entry.id);
    if (at >= 0) next[at] = entry;
    else {
      let place = next.length;
      while (place > 0 && (next[place - 1]?.at ?? 0) > entry.at) place -= 1;
      next.splice(place, 0, entry);
    }
  }
  return next;
}

/**
 * The newest page read again over what is held: what it holds is the record
 * now. Entries before it stay only while the two meet; past a gap longer
 * than a page they would hide what was missed, so they are read again.
 */
export function withNewestPage(
  held: Pick<Talk, "entries" | "hasMore">,
  page: { entries: readonly MainSessionEntry[]; hasMore: boolean },
): Pick<Talk, "entries" | "hasMore"> {
  const first = page.entries[0];
  const meets = first ? held.entries.findIndex((entry) => entry.id === first.id) : -1;
  if (!page.hasMore || meets < 0) return { entries: [...page.entries], hasMore: page.hasMore };
  return { entries: [...held.entries.slice(0, meets), ...page.entries], hasMore: held.hasMore };
}

/** `sessions` with `summary` in its place, or last. */
function withSummary(sessions: readonly MainSessionSummary[], summary: MainSessionSummary) {
  return sessions.some((session) => session.id === summary.id)
    ? sessions.map((session) => (session.id === summary.id ? summary : session))
    : [...sessions, summary];
}

const get = useMainSessions.getState;
const set = useMainSessions.setState;

/** Rises whenever everything read belongs to another home, so an answer from before is dropped. */
let reading = 0;
/** Entries pushed while a session's newest page is being read, which may miss them. */
const pushedMeanwhile = new Map<string, Map<string, MainSessionEntry>>();

function patchTalk(id: string, patch: (talk: Talk) => Partial<Talk>): void {
  set((view) => {
    const talk = view.talks[id];
    return talk ? { talks: { ...view.talks, [id]: { ...talk, ...patch(talk) } } } : {};
  });
}

/** Reads a session's newest page; one already read keeps showing meanwhile. */
export async function readTalk(id: string): Promise<void> {
  if (pushedMeanwhile.has(id)) return;
  const asked = reading;
  const meanwhile = new Map<string, MainSessionEntry>();
  pushedMeanwhile.set(id, meanwhile);
  set((view) => ({
    talks: {
      ...view.talks,
      [id]: {
        ...(view.talks[id] ?? { entries: [], hasMore: false, readingOlder: false }),
        state: view.talks[id]?.state === "ready" ? "ready" : "reading",
      },
    },
  }));
  try {
    const page = await window.infinitary.mainSessions.read({ id, limit: TALK_PAGE });
    if (asked !== reading) return;
    patchTalk(id, (talk) => {
      const read = withNewestPage(talk, page);
      return {
        entries: withEntries(read.entries, [...meanwhile.values()]),
        hasMore: read.hasMore,
        state: "ready",
      };
    });
  } catch {
    if (asked === reading)
      patchTalk(id, (talk) => ({ state: talk.state === "ready" ? "ready" : "failed" }));
  } finally {
    if (pushedMeanwhile.get(id) === meanwhile) pushedMeanwhile.delete(id);
  }
}

/** Reads the page before the oldest entry held. */
export async function readOlder(id: string): Promise<void> {
  const talk = get().talks[id];
  const oldest = talk?.entries[0];
  if (!talk?.hasMore || talk.readingOlder || !oldest) return;
  const asked = reading;
  patchTalk(id, () => ({ readingOlder: true }));
  try {
    const page = await window.infinitary.mainSessions.read({
      id,
      before: oldest.id,
      limit: TALK_PAGE,
    });
    if (asked !== reading) return;
    patchTalk(id, (now) =>
      // The newest page may have been read anew meanwhile, from another oldest entry.
      now.entries[0]?.id === oldest.id
        ? {
            entries: [
              ...page.entries.filter((entry) => !now.entries.some((held) => held.id === entry.id)),
              ...now.entries,
            ],
            hasMore: page.hasMore,
            readingOlder: false,
          }
        : { readingOlder: false },
    );
  } catch {
    if (asked === reading) patchTalk(id, () => ({ readingOlder: false }));
  }
}

function heard({ summary, entries }: MainSessionChange): void {
  if (get().status === "refused") return;
  const meanwhile = pushedMeanwhile.get(summary.id);
  for (const entry of entries) meanwhile?.set(entry.id, entry);
  set((view) => {
    const talk = view.talks[summary.id];
    return {
      sessions: withSummary(view.sessions, summary),
      ...(talk && entries.length > 0
        ? {
            talks: {
              ...view.talks,
              [summary.id]: { ...talk, entries: withEntries(talk.entries, entries) },
            },
          }
        : {}),
    };
  });
}

/** Whether the first mate that refused the list has main sessions at all. */
async function whyRefused(): Promise<"refused" | "away" | "failed"> {
  // The list can be refused before the window has read which computer this is.
  const thisMac =
    useShellStore.getState().thisMac ??
    (await window.infinitary.devices.thisMac().catch(() => null));
  if (changesOff(thisMac)) return "away";
  // A view reads it from each welcome, and asks its first mate nothing to learn it.
  if (isView(thisMac)) return thisMac.mainSessions ? "failed" : "refused";
  try {
    const { changes } = await window.infinitary.app.healthcheck();
    return changes?.includes("main-sessions") ? "failed" : "refused";
  } catch {
    return "failed";
  }
}

/**
 * The stage once its first mate turns out to have no main sessions. Until
 * then the home stood over the stack, so nothing on it counted as shown: the
 * card there now is the one the window opened on, in sight with no entrance
 * and not news.
 */
export function withoutHome(
  s: Pick<
    ShellState,
    | "homeStage"
    | "cards"
    | "cardIndex"
    | "heldBackCardIds"
    | "records"
    | "conversation"
    | "viewBand"
    | "cardView"
    | "listOpen"
    | "unreadCardIds"
    | "bootCardId"
  >,
): Pick<ShellState, "homeStage" | "homeBoard" | "bootCardId" | "unreadCardIds"> {
  const bare = { homeStage: null, homeBoard: null };
  if (!homeShown(s)) return { ...bare, bootCardId: s.bootCardId, unreadCardIds: s.unreadCardIds };
  const after = { ...s, homeStage: null };
  return {
    ...bare,
    bootCardId: shownEntry(after)?.id ?? null,
    unreadCardIds: centerView(after) === "stack" ? withoutShown(s, s.cardIndex) : s.unreadCardIds,
  };
}

/** Reads the list, then what is shown; also the retry after a failure and after a lost link. */
export async function readSessions(): Promise<void> {
  const asked = reading;
  try {
    const sessions = await window.infinitary.mainSessions.list();
    if (asked !== reading) return;
    set({ status: "ready", sessions });
    void readOwn(asked);
    if (useShellStore.getState().homeStage === null)
      useShellStore.setState({ homeStage: "home", conversation: null });
    // Every conversation already opened may have moved on meanwhile.
    const shown = shownSession(get()).id;
    for (const id of new Set([shown, ...Object.keys(get().talks)])) void readTalk(id);
  } catch {
    const why = await whyRefused();
    if (asked !== reading) return;
    // What was read stays on screen; the link coming back reads it again.
    if (get().status === "ready") return;
    set({ status: why });
    if (why === "refused") useShellStore.setState(withoutHome);
  }
}

/** Whether this home has sessions of the captain's own (`own-sessions.md`); an older one draws none of it. */
async function readOwn(asked: number): Promise<void> {
  try {
    const { changes } = await window.infinitary.app.healthcheck();
    if (asked === reading) set({ own: changes?.includes("own-sessions") ?? false });
  } catch {
    // What was read before stays; the next read asks again.
  }
}

/** Shows a session, and reads it the first time it is shown. */
export function chooseSession(id: string): void {
  set({ chosen: id });
  try {
    window.localStorage.setItem(CHOSEN_KEY, id);
  } catch {
    // The choice then lasts until the window closes.
  }
  if (!get().talks[id]) void readTalk(id);
}

/** A session the captain made or changed, in the list at once; its words when nothing changed. */
async function settled(ask: () => Promise<MainSessionEditResult>): Promise<MainSessionEditResult> {
  try {
    const result = await ask();
    if (result.ok) set((view) => ({ sessions: withSummary(view.sessions, result.session) }));
    return result;
  } catch {
    return { ok: false, text: m.mainSessionNotSaved() };
  }
}

/** Makes a session and shows it, with the caret in its message box. */
export async function createSession(session: MainSessionCreate): Promise<MainSessionEditResult> {
  const result = await settled(() => window.infinitary.mainSessions.create(session));
  if (result.ok) {
    set({ archivedShown: false });
    useShellStore.getState().goHome();
    chooseSession(result.session.id);
    useShellStore.getState().focusMainMessage();
  }
  return result;
}

/** Renames a session, changes its repositories, archives it or brings it back. */
export async function editSession(edit: MainSessionEdit): Promise<MainSessionEditResult> {
  const result = await settled(() => window.infinitary.mainSessions.edit(edit));
  // An archived session leaves the list, and what is read next stands in its place.
  if (result.ok && edit.archived === true && shownSession(get()).id === edit.id) {
    const next = listedSessions(get().sessions)[0];
    if (next) chooseSession(next.id);
  }
  if (result.ok && edit.archived === false) set({ archivedShown: false });
  return result;
}

/** Chat or Board, in a window with room for one of them (docs/renderer.md, "The home screen"). */
export function showBoardAlone(boardShown: boolean): void {
  set({ boardShown });
}

/** Opens the dialog that makes a session, or changes one's repositories. */
export function openSessionDialog(dialog: SessionDialogAsk): void {
  if (get().own) set({ dialog });
}

export function closeSessionDialog(): void {
  set({ dialog: null });
}

/** The sidebar's list: the archived sessions, or the others. */
export function showArchived(archivedShown: boolean): void {
  set({ archivedShown });
}

/** Tells the core the captain has read a session to its foot. */
export function markSessionRead(id: string): void {
  if (!get().sessions.some((session) => session.id === id && session.unread > 0)) return;
  void window.infinitary.mainSessions.markRead(id).then(
    () =>
      set((view) => ({
        sessions: view.sessions.map((session) =>
          session.id === id ? { ...session, unread: 0 } : session,
        ),
      })),
    () => undefined,
  );
}

/** Cuts the reply being written; work already handed over goes on. */
export function stopSession(id: string): void {
  void window.infinitary.mainSessions.stop(id).catch(() => undefined);
}

/** The session the message box sends to, or null while this window has no main sessions. */
export function sendsTo(): string | null {
  return useShellStore.getState().homeStage === null ? null : shownSession(get()).id;
}

/**
 * A reply on a card (docs/main-sessions.md, "Cards"): it goes to the main
 * session the card stands in. Null where the first mate's computer has none
 * that take cards, and for `/feedback`, which is the first mate's: the
 * caller then sends it to the card's author, as every reply went before.
 */
export async function replyInMainSession(
  reply: MainSessionCardReply,
): Promise<MainSessionCardReplyResult | null> {
  if (isFeedbackRequest(reply.text)) return null;
  if (!(await sessionsNow()).some((session) => session.takesCards)) return null;
  return window.infinitary.mainSessions.replyOnCard(reply);
}

/** The sessions as read; the card overlay follows no conversation, so it asks which there are. */
async function sessionsNow(): Promise<readonly MainSessionSummary[]> {
  if (get().status === "ready") return get().sessions;
  try {
    return await window.infinitary.mainSessions.list();
  } catch {
    return [];
  }
}

/** What a conversation is called, also before this window has read the list. */
export function sessionNamed(id: string): string {
  const session = get().sessions.find((each) => each.id === id);
  return session ? sessionName(session) : m.mainSessionGeneral();
}

/**
 * Follows the main sessions for as long as the window's shell is up. The
 * home is drawn at once, before the first answer, so the window never opens
 * on one screen and turns into another.
 */
export function followMainSessions(): () => void {
  const api = window.infinitary.mainSessions;
  useShellStore.setState({ homeStage: "home" });
  const stops = [api.onChange(heard)];
  set({ chosen: keptChoice() });
  stops.push(
    useShellStore.subscribe((s, before) => {
      if (s.firstMates !== before.firstMates && before.firstMates) {
        const shown = (mates: typeof s.firstMates) => mates?.shown;
        if (shown(s.firstMates) !== shown(before.firstMates)) {
          // Another first mate: nothing read so far is theirs.
          reading += 1;
          pushedMeanwhile.clear();
          set({ ...START, chosen: keptChoice() });
          useShellStore.setState({ homeStage: "home" });
          void readSessions();
          return;
        }
      }
      if (s.thisMac === before.thisMac) return;
      const has = (mac: typeof s.thisMac) => isView(mac) && mac.mainSessions === true;
      // Read again after a gap, or once its first mate updated to a version with them.
      if (
        linkCameBack(before.thisMac, s.thisMac) ||
        s.thisMac?.caughtUp !== before.thisMac?.caughtUp ||
        (changesOff(before.thisMac) && !changesOff(s.thisMac)) ||
        has(s.thisMac) !== has(before.thisMac)
      )
        void readSessions();
    }),
  );
  void readSessions();
  return () => {
    reading += 1;
    pushedMeanwhile.clear();
    for (const stop of stops) stop();
    set(START);
    useShellStore.setState({ homeStage: null, homeBoard: null });
  };
}

/** The general session's name is the window's own word; every other has the captain's. */
export function sessionName(session: MainSessionSummary): string {
  return session.name ?? m.mainSessionGeneral();
}
