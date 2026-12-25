import { callOn, useCallStore } from "../call/callController";
import { useShellStore } from "./store";

/**
 * Whether the first mate listens: a call is on, hold-to-talk is recording,
 * or the main message has a draft. Only whether, so typing never re-renders the stage.
 */
export const useListening = () => {
  const onCall = useCallStore(callOn);
  return useShellStore((s) => s.recording || s.inputText.length > 0) || onCall;
};
