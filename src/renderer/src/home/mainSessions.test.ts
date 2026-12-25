import { GENERAL_MAIN_SESSION, type MainSessionEntry } from "@shared/mainSession";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useShellStore } from "../app/store";
import { card, resetShell } from "../app/storeTestKit";
import {
  listedSessions,
  replyInMainSession,
  shownSession,
  useMainSessions,
  withEntries,
  withNewestPage,
  withoutHome,
} from "./mainSessions";
import { smallCards } from "./smallCards";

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

  it("is the chosen one, else the general one", () => {
    expect(shownSession({ sessions, chosen: "web" })).toBe(web);
    expect(shownSession({ sessions, chosen: null })).toBe(general);
  });

  it("is still one when the chosen one is gone, or before the list is read", () => {
    expect(shownSession({ sessions, chosen: "gone" })).toBe(general);
    expect(shownSession({ sessions: [], chosen: "web" }).id).toBe(general.id);
  });

  it("is listed with General last, and an archived one only among the archived", () => {
    const away = { ...web, archivedAt: 5 };
    expect(listedSessions([general, app, away], false)).toEqual([app, general]);
    expect(listedSessions([general, app, away], true)).toEqual([away]);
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

describe("a reply on a card", () => {
  const app = { id: "app", name: "app", state: "idle", unread: 0 } as const;
  const fresh = useMainSessions.getState();
  afterEach(() => {
    useMainSessions.setState(fresh, true);
    vi.unstubAllGlobals();
    resetShell();
  });
  function bridge(answer: unknown = { ok: true, session: "app" }) {
    const replyOnCard = vi.fn(async () => answer);
    const send = vi.fn(async () => ({ ok: true }));
    const reply = vi.fn(async () => ({ cardId: "plan", messages: [] }));
    vi.stubGlobal("window", {
      infinitary: {
        mainSessions: { replyOnCard, send, read: async () => ({ entries: [], hasMore: false }) },
        cards: { reply },
      },
    });
    return { replyOnCard, send, reply };
  }

  it("goes to the main session only where one takes cards, and /feedback to the first mate", async () => {
    const { replyOnCard } = bridge();
    useMainSessions.setState({ status: "ready", sessions: [app] });
    expect(await replyInMainSession({ cardId: "plan", text: "why?" })).toBeNull();
    useMainSessions.setState({ sessions: [{ ...app, takesCards: true }] });
    expect(await replyInMainSession({ cardId: "plan", text: "/feedback slow" })).toBeNull();
    expect(replyOnCard).not.toHaveBeenCalled();
    expect(await replyInMainSession({ cardId: "plan", text: "why?" })).toMatchObject({ ok: true });
    expect(replyOnCard).toHaveBeenCalledExactlyOnceWith({ cardId: "plan", text: "why?" });
  });

  it("sent from the opened card keeps the draft when refused, and never reaches the author", async () => {
    const { reply } = bridge({ ok: false, text: "That card is gone." });
    useMainSessions.setState({ status: "ready", sessions: [{ ...app, takesCards: true }] });
    useShellStore.setState({ cards: [card({ id: "plan", status: "ready" })], cardIndex: 0 });
    useShellStore.getState().setReplyDraft("plan", "why?");
    await useShellStore.getState().sendReply("plan");
    expect(useShellStore.getState().replyDrafts.plan).toBe("why?");
    expect(useShellStore.getState().replyErrors.plan).toBe("That card is gone.");
    expect(reply).not.toHaveBeenCalled();
  });

  it("from the message box is about its card, and comes back about it when refused", async () => {
    const { replyOnCard, send } = bridge({ ok: false, text: "That card is gone." });
    useMainSessions.setState({ status: "ready", sessions: [{ ...app, takesCards: true }] });
    const about = { cardId: "plan", title: "The plan" };
    useShellStore.setState({ homeStage: "home" });
    useShellStore.getState().writeAbout(about);
    useShellStore.getState().setInputText("why?");
    useShellStore.getState().submit();
    expect(useShellStore.getState().about).toBeNull();
    await vi.waitFor(() => expect(useShellStore.getState().about).toEqual(about));
    expect(useShellStore.getState().inputText).toBe("why?");
    expect(replyOnCard).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("many cards in a row", () => {
  const at = 1;
  const raised = (id: string, cardId = id): MainSessionEntry => ({ id, at, type: "card", cardId });

  it("draws the newest three of a run whole, and an entry of a card that came again as its line", () => {
    const small = smallCards([
      raised("a"),
      raised("b"),
      raised("c"),
      raised("d"),
      raised("e"),
      said("talk", 1),
      raised("e2", "e"),
      raised("f"),
    ]);
    expect([...small].sort()).toEqual(["a", "b", "e"]);
  });
});
