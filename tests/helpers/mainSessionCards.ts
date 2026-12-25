import { mainSessionCardStack } from "@core/mainSession/cardStack";
import { MainSessions } from "@core/mainSession/mainSessions";
import { MainSessionStore } from "@core/mainSession/store";
import type { BoundTool } from "@core/session/tools";
import { vi } from "vitest";
import { type setup, tick } from "./crewHarness";
import { fakeSessionFactory } from "./fakeSession";

type Harness = Pick<ReturnType<typeof setup>, "db" | "supervisor" | "inbox" | "tasks">;

/** The main sessions over a crew harness's real stack, crew and record; only their model is played. */
export function mainSessionsOver(h: Harness, projects: { id: string; name: string }[]) {
  const store = new MainSessionStore(h.db);
  h.supervisor.overrides.setMainSessions(store);
  const factory = fakeSessionFactory("pi");
  const opened = new Map<string, BoundTool[]>();
  const sessions = new MainSessions({
    store,
    inbox: h.inbox,
    tasks: h.tasks,
    now: () => Date.now(),
    projects: () => projects.map((project) => ({ ...project, repositories: [] })),
    scratchDir: (id) => `/scratch/${id}`,
    stagingDir: (id) => `/staging/${id}`,
    removeFiles: async () => {},
    firstmate: { handOver: vi.fn(), pokeInbox: vi.fn() } as never,
    cards: mainSessionCardStack(h.supervisor, h.tasks),
    approvals: { resume: vi.fn(), withdraw: vi.fn(() => ""), withdrawGone: vi.fn() },
    open: async (id, _project, tools) => {
      opened.set(id, tools);
      return {
        session: await factory.open({ owner: id } as Parameters<typeof factory.open>[0]),
        model: { provider: "fm-mock", id: "mock-1" },
        accountId: "account-1",
        resumed: false,
      };
    },
    key: () => "fm-mock/mock-1",
    pause: () => undefined,
    loadImages: () => [],
    usage: vi.fn(),
    cutOff: vi.fn(),
    push: vi.fn(),
    log: (line) => {
      throw new Error(line);
    },
  });
  return {
    store,
    sessions,
    factory,
    entries: (id: string) => sessions.read({ id, limit: 200 }).entries,
    call: async (id: string, name: string, input: Record<string, unknown>) => {
      const tool = opened.get(id)?.find((each) => each.name === name);
      if (!tool) throw new Error(`no tool ${name}`);
      return (await tool.run(input as never)).text;
    },
    /** Every prompt the played model of any conversation was given. */
    heard: () =>
      factory.sessions
        .flatMap((session) => [
          ...session.prompts.map((each) => each.text),
          ...session.steers.map((each) => each.text),
        ])
        .join("\n"),
    settleTurn: async () => {
      const session = factory.sessions.at(-1);
      session?.emit({ type: "turn_closed", text: "Noted." });
      session?.settle();
      await tick();
    },
  };
}
