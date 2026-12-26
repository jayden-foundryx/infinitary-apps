import { expect, it } from "vitest";
import { fakeBinding } from "../../../tests/helpers/fakeSession";
import { mainSessionPrompt, sessionPlaceWords } from "../prompts/mainSession";
import { mainSessionSpec } from "./preset";

const place = {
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

it("tells the session what is never its to do, and names no repository, so changing them keeps the conversation", () => {
  const told = mainSessionPrompt(place);
  expect(told).toContain("the newest one is the whole list");
  expect(told).toContain("Never change anything in those folders");
  expect(told).toContain("Those copies and /scratch/one/tmp are the only places you can write");
  expect(told).toContain("Your commands hold no sign-in");
  expect(told).toContain("nothing you write counts as one");
  expect(told).toContain("it never lets you write elsewhere, push or deploy");
  expect(told).toContain("only they count as the captain's consent");
});

it("lists the repositories it holds, and offers a session where it holds none", () => {
  const app = { id: "repo-app", name: "app", path: "/repos/app" };
  const api = { id: "repo-api", name: "api", path: null };
  const held = sessionPlaceWords({ name: "Checkout", repositories: [app, api], added: [app, api] });
  expect(held).toContain('the session "Checkout"');
  expect(held).toContain("app (repo-app): /repos/app");
  expect(held).toMatch(/api \(repo-api\): only on another computer/);
  const general = sessionPlaceWords({ repositories: [], added: [app, api] });
  expect(general).toContain("It holds no repository");
  expect(general).toMatch(/call offer_session .*app \(repo-app\), api \(repo-api\)/);
  expect(sessionPlaceWords({ repositories: [], added: [] })).toContain("They have added none");
});
