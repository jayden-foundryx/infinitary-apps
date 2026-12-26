import * as m from "@shared/i18n/messages.generated";
import type { MainSessionSummary } from "@shared/mainSession";
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { dayWords, sameDay } from "../app/ConversationCard";
import { useCommandKeys } from "../app/keyHints";
import { MateMark } from "../app/LastTurn";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { isView } from "../devices/viewWords";
import { Entry } from "./entries";
import {
  markSessionRead,
  readOlder,
  readSessions,
  readTalk,
  stopSession,
  type Talk as TalkState,
  useMainSessions,
} from "./mainSessions";
import { smallCards } from "./smallCards";

/** How close to the oldest end a scroll comes before the page before it is read. */
const EDGE_PX = 120;
/** How far short of the foot still counts as reading the newest. */
const FOOT_SLACK_PX = 48;

let scroller: HTMLElement | null = null;

/** Page Up and Page Down from the message box, as they page the shown card. */
export function scrollTalk(dir: 1 | -1): boolean {
  if (!scroller) return false;
  scroller.scrollBy({ top: dir * scroller.clientHeight * 0.85 });
  return true;
}

function windowPresent(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

/** Why there is no conversation to draw, and the one thing to do about it. */
function Instead({ words, retry }: { words: string; retry?: () => void }) {
  return (
    <div className="home-instead" role="status">
      <p>{words}</p>
      {retry && (
        <Button variant="secondary" size="sm" onClick={retry}>
          {m.shellCallTryAgain()}
        </Button>
      )}
    </div>
  );
}

/**
 * The shown main session's conversation (docs/renderer.md, "The home
 * screen"): oldest first, kept at its foot while the reader is there and
 * where they stand once they scroll up. Reading it to the foot in the
 * window in front is what marks it read.
 */
export function Talk({
  session,
  talk,
  away,
  greeting,
  aside,
}: {
  session: MainSessionSummary;
  talk: TalkState | undefined;
  away: boolean;
  /** What an empty conversation shows in place of its one line. */
  greeting: ReactNode;
  /** The way to the cards that stand in no conversation, at the foot. */
  aside?: ReactNode;
}) {
  const status = useMainSessions((s) => s.status);
  const thisMac = useShellStore((s) => s.thisMac);
  const submitted = useShellStore((s) => s.submitted);
  const body = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const atFoot = useRef(true);
  const [below, setBelow] = useState(false);
  const measured = useRef<{ first: string | undefined; height: number; room: number }>({
    first: undefined,
    height: 0,
    room: 0,
  });
  const [present, setPresent] = useState(windowPresent);
  const stopKeys = useCommandKeys("main-sessions.stop");
  const entries = talk?.entries ?? [];
  const small = smallCards(entries);
  const first = entries[0]?.id;
  const last = entries.at(-1);

  useEffect(() => {
    scroller = body.current;
    return () => {
      scroller = null;
    };
  }, []);

  useEffect(() => {
    const update = () => setPresent(windowPresent());
    for (const type of ["focus", "blur"]) window.addEventListener(type, update);
    document.addEventListener("visibilitychange", update);
    return () => {
      for (const type of ["focus", "blur"]) window.removeEventListener(type, update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  // The captain's own message brings them back to the foot, where the reply comes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each send is the sign
  useLayoutEffect(() => {
    atFoot.current = true;
  }, [submitted]);

  // Before paint: at the foot it follows what is written; a page read in
  // above leaves the reader on the words they were reading.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the entries are what changed the height
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const before = measured.current;
    if (atFoot.current) element.scrollTop = element.scrollHeight;
    else if (before.first !== undefined && before.first !== first)
      element.scrollTop += element.scrollHeight - before.height;
    measured.current = { first, height: element.scrollHeight, room: element.clientHeight };
    if (talk?.hasMore && element.scrollHeight <= element.clientHeight) void readOlder(session.id);
  }, [entries, first, submitted]);

  // A card's body, a picture or the window's size changes the height without an entry.
  useEffect(() => {
    const element = body.current;
    const inner = list.current;
    if (!element || !inner) return;
    const sizes = new ResizeObserver(() => {
      if (atFoot.current) element.scrollTop = element.scrollHeight;
      measured.current = {
        ...measured.current,
        height: element.scrollHeight,
        room: element.clientHeight,
      };
    });
    sizes.observe(inner);
    sizes.observe(element);
    return () => sizes.disconnect();
  }, []);

  // `below` also runs this again once the reader comes to the foot.
  useEffect(() => {
    if (!away && present && !below && talk?.state === "ready" && session.unread > 0)
      markSessionRead(session.id);
  }, [away, present, below, talk?.state, session.id, session.unread]);

  const writing = last?.type === "reply" && last.streaming === true;
  // Only a reply that finished while it was on screen is read out.
  const heard = useRef<string | null>(null);
  if (writing && last) heard.current = last.id;
  const said =
    last?.type === "reply" && !last.streaming && heard.current === last.id ? last.text : "";

  let instead: ReactNode = null;
  if (entries.length === 0) {
    if (status === "away" && isView(thisMac))
      instead = <Instead words={m.devicesRemoteOutOfReach({ name: thisMac.name })} />;
    else if (status === "failed")
      instead = <Instead words={m.mainSessionReadFailed()} retry={() => void readSessions()} />;
    else if (talk?.state === "failed")
      instead = (
        <Instead words={m.mainSessionReadFailed()} retry={() => void readTalk(session.id)} />
      );
    else if (talk?.state === "ready")
      instead = greeting ?? <Instead words={m.mainSessionNothingYet()} />;
    else instead = <Instead words={m.mainSessionReading()} />;
  }

  return (
    <>
      <div
        ref={body}
        className="home-talk"
        data-home-talk={session.id}
        data-column-start=""
        // The arrows and Page Up and Down scroll it once focus is here.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroller a keyboard must reach
        tabIndex={0}
        role="log"
        aria-live="off"
        aria-label={m.shellConversationHeading()}
        aria-busy={session.state === "working"}
        onScroll={(event) => {
          const element = event.currentTarget;
          // A resize scrolls too, before the observer above puts the foot back.
          const { height, room } = measured.current;
          const resizing = height !== element.scrollHeight || room !== element.clientHeight;
          if (atFoot.current && resizing) return;
          atFoot.current =
            element.scrollHeight - element.scrollTop - element.clientHeight < FOOT_SLACK_PX;
          setBelow(!atFoot.current);
          if (element.scrollTop < EDGE_PX) void readOlder(session.id);
        }}
      >
        <div ref={list} className="home-entries">
          {talk?.readingOlder && (
            <p className="conversation-notice">{m.shellConversationReadingEarlier()}</p>
          )}
          {instead}
          {entries.map((entry, index) => {
            const before = entries[index - 1];
            return (
              <Fragment key={entry.id}>
                {(!before || !sameDay(before.at, entry.at)) && (
                  <div className="conversation-day">{dayWords(entry.at, Date.now())}</div>
                )}
                <Entry entry={entry} away={away} small={small.has(entry.id)} />
              </Fragment>
            );
          })}
        </div>
      </div>
      <div className="home-foot" data-home-state={session.state}>
        {session.state === "working" ? (
          <>
            {!writing && (
              <span className="home-working">
                <MateMark working />
                {m.shellLastTurnWorking()}
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              data-home-stop=""
              {...stopKeys}
              onClick={() => stopSession(session.id)}
            >
              {m.mainSessionStop()}
            </Button>
          </>
        ) : session.state === "paused" ? (
          <span role="status">{session.why ?? m.mainSessionPaused()}</span>
        ) : null}
        <span className="home-foot-end">{aside}</span>
        {below && (
          <Button
            variant="ghost"
            size="sm"
            data-home-newest=""
            onClick={() => {
              const element = body.current;
              if (element) element.scrollTop = element.scrollHeight;
            }}
          >
            {m.mainSessionToNewest()}
          </Button>
        )}
      </div>
      <div className="home-said" role="status">
        {said}
      </div>
    </>
  );
}
