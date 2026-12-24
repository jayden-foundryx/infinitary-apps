import type { TaskView } from "@shared/tasks";
import { useEffect, useState, useSyncExternalStore } from "react";
import { taskKeyIndex } from "../cards/taskLinks";

/** Tasks read by their id because the board no longer lists them, for this window's life. */
const closed = new Map<string, TaskView>();

/**
 * A task a main session handed over or got a result from: its row on the
 * board as it changes, or its record once it left the board. Undefined
 * while neither is read.
 */
export function useHomeTask(taskId: string): TaskView | undefined {
  useEffect(() => taskKeyIndex.hold(), []);
  useSyncExternalStore(taskKeyIndex.subscribe, taskKeyIndex.version);
  const listed = taskKeyIndex.byId(taskId);
  const [, setRead] = useState(0);
  const missing = listed === undefined && !closed.has(taskId);
  useEffect(() => {
    if (!missing) return;
    let live = true;
    window.infinitary.tasks.detail(taskId).then(
      (task) => {
        closed.set(taskId, task);
        if (live) setRead((times) => times + 1);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [missing, taskId]);
  return listed ?? closed.get(taskId);
}
