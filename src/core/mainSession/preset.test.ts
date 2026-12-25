import { expect, it } from "vitest";
import { fakeBinding } from "../../../tests/helpers/fakeSession";
import { mainSessionPrompt } from "../prompts/mainSession";
import { mainSessionSpec } from "./preset";

const place = {
  project: "Harbor",
  repositories: [
    { id: "repo-app", name: "app", path: "/repos/app" },
    { id: "repo-api", name: "api", path: null },
  ],
  scratchDir: "/scratch/one/copies",
  tempDir: "/scratch/one/tmp",
};

/** The main session's role on the one session contract (docs/main-sessions.md). */
it("is a rolling conversation confined to reads, in a folder the host writes, that a message can steer", () => {
  const reads = { readRefusal: async () => undefined };
  const actionGate = async () => ({ run: false, step: "ask" as const, key: "act-1" });
  const spec = mainSessionSpec({
    owner: "main-session-one",
    place,
    binding: fakeBinding("account-1"),
    model: { provider: "fm-mock", id: "mock-1" },
    tools: [],
    recordDir: "/record",
    reads,
    ownDir: "/scratch/one",
    clientDir: "/scratch/one/client",
    approval: () => ({ mode: "bypass" }) as never,
    actionGate,
    summaryPoint: () => 80 as never,
  });
  expect(spec).toMatchObject({
    owner: "main-session-one",
    cwd: "/scratch/one",
    scratch: "/scratch/one/client",
    builtins: "coding",
    confined: reads,
    actionGate,
    shape: { turns: "rolling", record: { dir: "/record" } },
    needs: { steer: "native" },
  });
});

it("tells the session what it can read, what it cannot, and what is never its to do", () => {
  const told = mainSessionPrompt(place);
  expect(told).toContain("the project Harbor");
  expect(told).toContain("app (repo-app): /repos/app");
  expect(told).toMatch(/api \(repo-api\): only on another computer/);
  expect(told).toContain("Never change anything in those folders");
  expect(told).toContain("Those copies and /scratch/one/tmp are the only places you can write");
  expect(told).toContain("Your commands hold no sign-in");
  expect(told).toContain("nothing you write counts as one");
  expect(told).toContain("it never lets you write elsewhere, push or deploy");
  expect(told).toContain("only they count as the captain's consent");
  expect(mainSessionPrompt({ repositories: [], scratchDir: "/s", tempDir: "/t" })).toContain(
    "No repository belongs to this session.",
  );
});
