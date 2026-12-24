import { type Card, cardPresentation, onStage } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { HandoverKind, MainSessionEntry } from "@shared/mainSession";
import { taskStatusOf } from "@shared/taskPresentation";
import { memo, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { CardTile } from "../app/ConversationCard";
import { MateMark } from "../app/LastTurn";
import { StackedCard } from "../app/stage/StackedCard";
import { useShellStore } from "../app/store";
import { LinkedText } from "../cards/LinkedText";
import { usePastCard } from "../cards/PastCard";
import type { CollectAnswers } from "../cards/PrototypeBody";
import { TaskKeyLink } from "../cards/TaskKey";
import { useSeenReport } from "../cards/useSeenReport";
import { Badge, type BadgeTone } from "../design/core/Badge";
import { TaskStatusMark } from "../design/core/TaskStatusMark";
import { useCardKind } from "../plugins/host";
import { useHomeTask } from "./homeTasks";
import { Prose } from "./Prose";

/**
 * One entry of a main session's conversation (design skill
 * `components/cards/MainSession`): the captain's words, a reply, work handed
 * to the crew with its tasks, a card with its own choices, or a result. A
 * card's press goes to the card's own task through the shell's one
 * `actOnCard`, exactly as it does on the stage.
 */
type EntryOf<T extends MainSessionEntry["type"]> = Extract<MainSessionEntry, { type: T }>;

function CaptainWords({ entry }: { entry: EntryOf<"captain"> }) {
  return (
    <div className="conversation-you">
      <div className="conversation-bubble" data-home-you="">
        <LinkedText text={entry.text} />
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
    </div>
  );
}

function Reply({ entry }: { entry: EntryOf<"reply"> }) {
  return (
    <div className="conversation-mate" data-home-reply={entry.streaming ? "writing" : "written"}>
      <MateMark working={entry.streaming === true} />
      <Prose text={entry.text} />
    </div>
  );
}

const HANDOVER_WORDS: Record<HandoverKind, () => string> = {
  validate: () => m.mainSessionKindValidate(),
  change: () => m.mainSessionKindChange(),
  answer: () => m.mainSessionKindAnswer(),
  deploy: () => m.mainSessionKindDeploy(),
};

/** One task as a row: its mark, its key as a link, and its title, which opens its record. */
function TaskRow({ taskId, lead }: { taskId: string; lead?: ReactNode }) {
  const task = useHomeTask(taskId);
  return (
    <div className="home-task" data-home-task={taskId}>
      {lead ?? (task ? <TaskStatusMark reading={taskStatusOf(task)} /> : null)}
      {task?.key ? <TaskKeyLink task={task}>{task.key}</TaskKeyLink> : null}
      <button
        type="button"
        className="home-task-title"
        onClick={() => useShellStore.getState().openRecord(taskId)}
      >
        {task?.title ?? m.shellCardTaskRecord()}
      </button>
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
            <TaskRow key={taskId} taskId={taskId} />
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

/** A card that waits, drawn whole with its choices. */
function LiveCard({ card }: { card: Card }) {
  const theme = useShellStore((s) => s.theme);
  const kind = useCardKind(cardPresentation(card));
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
    <div ref={box} className="home-card" data-home-card={card.id}>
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
        // Its conversation is read and answered on the card itself.
        chatOpens={() => useShellStore.getState().focusCard(card.id)}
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

function CardEntry({ cardId, away }: { cardId: string; away: boolean }) {
  const card = useShellStore((s) => s.cards.find((held) => held.id === cardId));
  const loaded = useShellStore((s) => s.cardsSnapshotLoaded);
  const place = useRef<HTMLDivElement>(null);
  // While a card stands over the home this one is not drawn twice; its room stays.
  const [height, setHeight] = useState(0);
  const waits = card !== undefined && card.ended === undefined && !card.minimized && onStage(card);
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
}: {
  entry: MainSessionEntry;
  /** Something stands over the home, so nothing here is on screen. */
  away: boolean;
}) {
  switch (entry.type) {
    case "captain":
      return <CaptainWords entry={entry} />;
    case "reply":
      return <Reply entry={entry} />;
    case "handover":
      return <HandedOver entry={entry} />;
    case "card":
      return <CardEntry cardId={entry.cardId} away={away} />;
    case "result":
      return <Result entry={entry} />;
  }
});
