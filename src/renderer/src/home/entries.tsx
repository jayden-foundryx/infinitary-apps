import { cardAnswerLines } from "@shared/cardAnswerLines";
import { noteTexts } from "@shared/cardNotes";
import { type Card, cardPresentation, onStage } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { HandoverKind, MainSessionEntry, PassedOn, SessionOffer } from "@shared/mainSession";
import { taskStatusOf } from "@shared/taskPresentation";
import { memo, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { CardTile } from "../app/ConversationCard";
import { MateMark } from "../app/LastTurn";
import { StackedCard } from "../app/stage/StackedCard";
import { useShellStore } from "../app/store";
import { useCardTask } from "../cards/cardTask";
import { LinkedText } from "../cards/LinkedText";
import { usePastCard } from "../cards/PastCard";
import type { CollectAnswers } from "../cards/PrototypeBody";
import { TaskKeyLink } from "../cards/TaskKey";
import { useSeenReport } from "../cards/useSeenReport";
import { Badge, type BadgeTone } from "../design/core/Badge";
import { Button } from "../design/core/Button";
import { TaskStatusMark } from "../design/core/TaskStatusMark";
import { useCardKind } from "../plugins/host";
import { useHomeTask } from "./homeTasks";
import { openSessionDialog, useMainSessions } from "./mainSessions";
import { Prose } from "./Prose";

/**
 * One entry of a main session's conversation (design skill
 * `components/cards/MainSession`): the captain's words, a reply, work handed
 * to the crew with its tasks, a card with its own choices, or a result. A
 * card's press goes to the card's own task through the shell's one
 * `actOnCard`, exactly as it does on the stage.
 */
type EntryOf<T extends MainSessionEntry["type"]> = Extract<MainSessionEntry, { type: T }>;

const PASS_STATE: Record<PassedOn["state"], () => string> = {
  waiting: () => m.mainSessionPassWaiting(),
  answered: () => m.mainSessionPassAnswered(),
  ended: () => m.mainSessionPassEnded(),
};

/** Opens a card: a live one in front, a closed one as it closed. */
function openCard(cardId: string): void {
  const shell = useShellStore.getState();
  if (shell.cards.some((card) => card.id === cardId)) shell.focusCard(cardId);
  else shell.openPastCard(cardId);
}

/** Words the main session passed on to a card's author, with its own note and how it stands. */
function Passed({ pass }: { pass: PassedOn }) {
  return (
    <div className="home-passed" data-home-passed={pass.state}>
      <p>
        <span>
          {pass.to === "crewmate" ? m.mainSessionPassedCrewmate() : m.mainSessionPassedFirstmate()}
        </span>
        <span>{PASS_STATE[pass.state]()}</span>
      </p>
      {pass.note ? <p>{pass.note}</p> : null}
    </div>
  );
}

function CaptainWords({ entry }: { entry: EntryOf<"captain"> }) {
  const { about, passed } = entry;
  const placed = about
    ? [...noteTexts(about.notes ?? []), ...cardAnswerLines(about.answers ?? [])]
    : [];
  return (
    <div className="conversation-you home-you">
      <div className="conversation-bubble" data-home-you="">
        {about ? (
          <button
            type="button"
            className="home-about"
            data-home-about={about.cardId}
            onClick={() => openCard(about.cardId)}
          >
            {m.mainSessionAboutCard({ title: about.title })}
          </button>
        ) : null}
        <LinkedText text={[entry.text, ...placed].filter(Boolean).join("\n")} />
        {entry.attached?.length ? (
          <ul className="home-attached">
            {entry.attached.map((name, index) => {
              // Two pictures may share a name; the list never reorders.
              const key = `${index}:${name}`;
              return <li key={key}>{name}</li>;
            })}
          </ul>
        ) : null}
      </div>
      {passed?.map((pass) => (
        <Passed key={`${pass.cardId}:${pass.line}`} pass={pass} />
      ))}
    </div>
  );
}

/** A session the reply suggests: New session opens filled in with it, and only the captain starts it. */
function Offer({ offer }: { offer: SessionOffer }) {
  const own = useMainSessions((s) => s.own);
  if (!own) return null;
  return (
    <span data-home-offer="">
      <Button
        variant="secondary"
        size="sm"
        onClick={() => openSessionDialog({ kind: "new", ...offer })}
      >
        {m.mainSessionOfferPress({ name: offer.name })}
      </Button>
    </span>
  );
}

function Reply({ entry }: { entry: EntryOf<"reply"> }) {
  return (
    <div className="conversation-mate" data-home-reply={entry.streaming ? "writing" : "written"}>
      {entry.streaming ? <MateMark working /> : <span className="home-mark" aria-hidden="true" />}
      <div className="home-reply">
        <Prose text={entry.text} />
        {entry.offer && <Offer offer={entry.offer} />}
      </div>
    </div>
  );
}

const HANDOVER_WORDS: Record<HandoverKind, () => string> = {
  validate: () => m.mainSessionKindValidate(),
  change: () => m.mainSessionKindChange(),
  answer: () => m.mainSessionKindAnswer(),
  deploy: () => m.mainSessionKindDeploy(),
};

/**
 * One task as a row: its mark, its key as a link, and its title, which opens
 * its record. A title the entry `named` over the row already is not said
 * twice; the key opens the task there.
 */
function TaskRow({ taskId, lead, named }: { taskId: string; lead?: ReactNode; named?: string }) {
  const task = useHomeTask(taskId);
  return (
    <div className="home-task" data-home-task={taskId}>
      {lead ?? (task ? <TaskStatusMark reading={taskStatusOf(task)} /> : null)}
      {task?.key ? <TaskKeyLink task={task}>{task.key}</TaskKeyLink> : null}
      {task?.key && task.title === named ? null : (
        <button
          type="button"
          className="home-task-title"
          onClick={() => useShellStore.getState().openRecord(taskId)}
        >
          {task?.title ?? m.shellCardTaskRecord()}
        </button>
      )}
      {task && !lead ? (
        <span className="home-task-state">
          {[task.repo?.name, taskStatusOf(task).word].filter(Boolean).join(" · ")}
        </span>
      ) : null}
    </div>
  );
}

function HandedOver({ entry }: { entry: EntryOf<"handover"> }) {
  const { handover, taskIds } = entry;
  return (
    <section className="home-handover" data-home-handover={handover.id}>
      <p className="home-handover-kind">
        <span>{m.mainSessionHandedOver()}</span>
        <span>{HANDOVER_WORDS[handover.kind]()}</span>
      </p>
      <p className="home-handover-title">{handover.title}</p>
      <p className="home-handover-goal">
        <LinkedText text={handover.goal} />
      </p>
      {taskIds.length > 0 ? (
        <div className="home-tasks">
          {taskIds.map((taskId) => (
            <TaskRow key={taskId} taskId={taskId} named={handover.title} />
          ))}
        </div>
      ) : (
        <p className="home-handover-goal">{m.mainSessionNoTasksYet()}</p>
      )}
    </section>
  );
}

const OUTCOME: Record<EntryOf<"result">["outcome"], { tone: BadgeTone; words: () => string }> = {
  done: { tone: "ok", words: () => m.mainSessionOutcomeDone() },
  dropped: { tone: "neutral", words: () => m.mainSessionOutcomeDropped() },
  failed: { tone: "danger", words: () => m.mainSessionOutcomeFailed() },
};

function Result({ entry }: { entry: EntryOf<"result"> }) {
  const { tone, words } = OUTCOME[entry.outcome];
  return (
    <div className="home-result" data-home-result={entry.outcome}>
      <TaskRow
        taskId={entry.taskId}
        lead={
          <Badge tone={tone} dot style={{ flexShrink: 0 }}>
            {words()}
          </Badge>
        }
      />
    </div>
  );
}

/** Chat on a card here: the message box takes it, or the card's own thread where no main session does. */
function chatAbout(card: Pick<Card, "id" | "title">): void {
  const shell = useShellStore.getState();
  if (useMainSessions.getState().sessions.some((session) => session.takesCards))
    shell.writeAbout({ cardId: card.id, title: card.title });
  else shell.focusCard(card.id);
}

/** A card that waits, drawn whole with its choices. */
function LiveCard({ card }: { card: Card }) {
  const theme = useShellStore((s) => s.theme);
  const kind = useCardKind(cardPresentation(card));
  const task = useCardTask(card);
  const waits = card.actions.length > 0;
  const box = useRef<HTMLDivElement>(null);
  // Seen once its head is in sight, as the stage's card is once it is shown.
  const [inSight, setInSight] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watcher = new IntersectionObserver((seen) => {
      const last = seen.at(-1);
      if (last) setInSight(last.isIntersecting);
    });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  useSeenReport(card, inSight);
  const collectRef = useRef<CollectAnswers | null>(null);
  const collect = useCallback<CollectAnswers>(
    (focusUnpicked) =>
      collectRef.current?.(focusUnpicked) ??
      Promise.resolve(useShellStore.getState().cardAnswers[card.id]),
    [card.id],
  );
  const loadThread = useShellStore((s) => s.loadThread);
  useEffect(() => loadThread(card.id), [loadThread, card.id]);
  return (
    <div
      ref={box}
      className="home-card"
      data-home-card={card.id}
      data-home-waits={waits ? "" : undefined}
      // The head above says whose card it is, so the card's own stays out.
      data-home-named={waits && task?.key ? "" : undefined}
    >
      {waits && (
        <p className="home-card-head">
          <span>
            {task?.key ? m.mainSessionFromCrew({ key: task.key }) : m.crewmateFirstmate()}
          </span>
          <span>{m.mainSessionWaitsForYou()}</span>
        </p>
      )}
      <StackedCard
        card={card}
        chrome={kind.chrome}
        theme={theme}
        size="regular"
        corner={false}
        // ⌘1 to ⌘4 press the stage's card, never one of several here.
        keyHints={false}
        style={{ flex: "none", height: "auto", maxHeight: "none", overflowY: "visible" }}
        collectRef={collectRef}
        collect={collect}
        // Chat writes about it in the message box, and the main session answers.
        chatOpens={() => chatAbout(card)}
        chatLabel={m.mainSessionReply()}
        onAction={(actionId, source, value, asked, mounted, input) =>
          useShellStore
            .getState()
            .actOnCard(card.id, actionId, source, value, asked, mounted, input)
        }
      />
    </div>
  );
}

/** A card that closed: its kind and title, and how it ended once opened. */
function ClosedCard({ cardId }: { cardId: string }) {
  const past = usePastCard(cardId);
  if (past?.state === "loading") return null;
  if (past?.state !== "ready")
    return <p className="conversation-notice">{m.mainSessionCardUnread()}</p>;
  const { card } = past;
  return (
    <CardTile
      card={{
        id: card.id,
        title: card.title,
        presentation: card.actions.length > 0 ? "decision" : "note",
        ...(card.taskKey ? { taskKey: card.taskKey } : {}),
      }}
      onOpen={(id) => useShellStore.getState().openPastCard(id)}
    />
  );
}

function CardEntry({ cardId, away, small }: { cardId: string; away: boolean; small: boolean }) {
  const card = useShellStore((s) => s.cards.find((held) => held.id === cardId));
  const loaded = useShellStore((s) => s.cardsSnapshotLoaded);
  const place = useRef<HTMLDivElement>(null);
  // While a card stands over the home this one is not drawn twice; its room stays.
  const [height, setHeight] = useState(0);
  const waits =
    !small && card !== undefined && card.ended === undefined && !card.minimized && onStage(card);
  useEffect(() => {
    const element = place.current;
    if (!element || away || !waits) return;
    const sizes = new ResizeObserver(() => setHeight(element.offsetHeight));
    sizes.observe(element);
    return () => sizes.disconnect();
  }, [away, waits]);
  if (!card) return loaded ? <ClosedCard cardId={cardId} /> : null;
  if (!waits)
    return (
      <CardTile
        card={{ id: card.id, title: card.title, presentation: cardPresentation(card) }}
        onOpen={(id) => useShellStore.getState().focusCard(id)}
      />
    );
  return (
    <div ref={place} style={away ? { height } : undefined}>
      {away ? null : <LiveCard card={card} />}
    </div>
  );
}

export const Entry = memo(function Entry({
  entry,
  away,
  small = false,
}: {
  entry: MainSessionEntry;
  /** Something stands over the home, so nothing here is on screen. */
  away: boolean;
  /** A card drawn as its one line: one of many that came together, or one that came again below. */
  small?: boolean;
}) {
  switch (entry.type) {
    case "captain":
      return <CaptainWords entry={entry} />;
    case "reply":
      return <Reply entry={entry} />;
    case "handover":
      return <HandedOver entry={entry} />;
    case "card":
      return <CardEntry cardId={entry.cardId} away={away} small={small} />;
    case "result":
      return <Result entry={entry} />;
  }
});
