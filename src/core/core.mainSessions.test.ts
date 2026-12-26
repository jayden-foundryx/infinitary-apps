import type { MainSessionChange } from "@shared/mainSession";
import { expect, it, vi } from "vitest";
import { fakeHost, waitFor } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { startCore } from "./index";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

/** The main sessions' requests over a whole booted core with no sign-in (docs/main-sessions.md). */
it("keeps the captain's message while no model can answer, and has it after a restart", async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  const userData = scratchDir("main-sessions-core-");
  let core = await startCore(fakeHost(userData).host);
  try {
    const pushed: MainSessionChange[] = [];
    core.events.subscribe((channel, payload) => {
      if (channel === "inf:main-sessions") pushed.push(payload as MainSessionChange);
    });
    expect(await core.dispatch("inf:main-sessions:list", [])).toEqual([
      { id: "general", state: "paused", why: expect.any(String), unread: 0, takesCards: true },
    ]);
    expect(
      await core.dispatch("inf:main-sessions:send", [{ id: "general", text: "An idea" }]),
    ).toEqual({ ok: true });
    const said = [expect.objectContaining({ type: "captain", text: "An idea" })];
    await waitFor(() => pushed.some((change) => change.entries.length > 0));
    expect(pushed.flatMap((change) => change.entries)).toEqual(said);
    expect(await core.dispatch("inf:main-sessions:list", [])).toEqual([
      { id: "general", state: "paused", why: expect.any(String), unread: 0, takesCards: true },
    ]);
    expect(
      await core.dispatch("inf:main-sessions:send", [{ id: "nowhere", text: "Hi" }]),
    ).toMatchObject({ ok: false });
    expect(await core.dispatch("inf:main-sessions:stop", [{ id: "general" }])).toEqual({
      ok: true,
    });
    expect(await core.dispatch("inf:main-sessions:mark-read", [{ id: "general" }])).toEqual({
      ok: true,
    });
    await core.dispose();

    core = await startCore(fakeHost(userData).host);
    expect(await core.dispatch("inf:main-sessions:read", [{ id: "general", limit: 10 }])).toEqual({
      entries: said,
      hasMore: false,
    });
  } finally {
    await core.dispose();
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
  }
}, 60_000);
