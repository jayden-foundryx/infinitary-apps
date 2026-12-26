import { create } from "zustand";

const KEY = "infinitary.home-panels";

function kept(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "shown";
  } catch {
    return false;
  }
}

/**
 * Whether the side panels stand beside the main sessions' home
 * (docs/renderer.md, "The home screen"). They are folded away there until the
 * captain asks for them, their pages running on; a card in front of the home
 * brings them back as it always did.
 */
export const useHomePanels = create<{ shown: boolean }>(() => ({ shown: kept() }));

export function toggleHomePanels(): void {
  const shown = !useHomePanels.getState().shown;
  useHomePanels.setState({ shown });
  try {
    window.localStorage.setItem(KEY, shown ? "shown" : "hidden");
  } catch {
    // The choice then lasts until the window closes.
  }
}
