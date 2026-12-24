import { GENERAL_MAIN_SESSION, type MainSessionEntry } from "@shared/mainSession";
import { describe, expect, it } from "vitest";
import { card } from "../app/storeTestKit";
import { shownSession, withEntries, withNewestPage, withoutHome } from "./mainSessions";

const said = (id: string, at: number, text = id): MainSessionEntry => ({
  id,
  at,
  type: "reply",
  text,
});
const ids = (entries: readonly MainSessionEntry[]) => entries.map((entry) => entry.id);

describe("the shown conversation", () => {
  const general = { id: GENERAL_MAIN_SESSION, state: "idle", unread: 0 } as const;
  const app = { id: "app", name: "app", state: "idle", unread: 0 } as const;
  const web = { id: "web", name: "web", state: "idle", unread: 0 } as const;
  const sessions = [general, app, web];

  it("is the chosen one, else the focused project's, else the general one", () => {
    expect(shownSession({ sessions, chosen: "web", focus: "app" })).toBe(web);
    expect(shownSession({ sessions, chosen: null, focus: "app" })).toBe(app);
    expect(shownSession({ sessions, chosen: null, focus: null })).toBe(general);
  });

  it("is still one when its project was removed, or before the list is read", () => {
    expect(shownSession({ sessions, chosen: "gone", focus: "gone" })).toBe(general);
    expect(shownSession({ sessions: [], chosen: "web", focus: null }).id).toBe(general.id);
  });
});

describe("what a push changes", () => {
  it("replaces an entry it names and places a new one by its time", () => {
    const held = [said("a", 1), said("b", 2), said("d", 4)];
    const next = withEntries(held, [said("b", 2, "grown"), said("c", 3), said("e", 5)]);
    expect(ids(next)).toEqual(["a", "b", "c", "d", "e"]);
    expect(next[1]).toMatchObject({ text: "grown" });
    expect(ids(held)).toEqual(["a", "b", "d"]);
  });
});

describe("the newest page read again", () => {
  const held = { entries: [said("a", 1), said("b", 2), said("c", 3)], hasMore: true };

  it("keeps what was read before it while the two meet", () => {
    const next = withNewestPage(held, { entries: [said("c", 3), said("d", 4)], hasMore: true });
    expect(ids(next.entries)).toEqual(["a", "b", "c", "d"]);
    expect(next.hasMore).toBe(true);
  });

  it("drops it past a gap, which older pages then fill, and when the page is the whole record", () => {
    const gap = withNewestPage(held, { entries: [said("x", 9)], hasMore: true });
    expect(ids(gap.entries)).toEqual(["x"]);
    expect(gap.hasMore).toBe(true);
    const whole = withNewestPage(held, { entries: [said("c", 3)], hasMore: false });
    expect(ids(whole.entries)).toEqual(["c"]);
    expect(whole.hasMore).toBe(false);
  });
});

describe("a first mate with no main sessions", () => {
  const covered = {
    homeStage: "home" as const,
    cards: [card({ id: "first", status: "ready" }), card({ id: "second", status: "ready" })],
    cardIndex: 0,
    heldBackCardIds: [],
    records: [],
    conversation: null,
    viewBand: 1 as const,
    cardView: "stack" as const,
    listOpen: true,
    unreadCardIds: ["first", "second"],
    bootCardId: null,
  };

  it("leaves the card on the stack as the one the window opened on, in sight and not new", () => {
    expect(withoutHome(covered)).toEqual({
      homeStage: null,
      homeBoard: null,
      bootCardId: "first",
      unreadCardIds: ["second"],
    });
  });

  it("changes neither once the stage is the stack's own", () => {
    const own = { ...covered, homeStage: null, bootCardId: "second" };
    expect(withoutHome(own)).toMatchObject({
      bootCardId: "second",
      unreadCardIds: ["first", "second"],
    });
  });

  it("shows no card where the stack is empty", () => {
    expect(withoutHome({ ...covered, cards: [], unreadCardIds: [] }).bootCardId).toBeNull();
  });
});
