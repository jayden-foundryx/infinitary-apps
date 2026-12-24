import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DeployWorld,
  deployWorld,
  passOf,
  SSH_KEY_REF,
  TOKEN_REF,
  TOKEN_VALUE,
} from "../../../tests/helpers/deployWorld";

// Intent: the captain's ask for a deploy agent whose production deploys always
// wait for their own final confirm, held by the app and never by an instruction
// (docs/deploys.md, "The production lock"). Each test is one way past the
// click that must stay shut. The SSH server is a stand-in on this computer.

// Real git, a shell and an SSH handshake per test: the slowest took 3.6 s alone.
vi.setConfig({ testTimeout: 20_000 });

let world: DeployWorld;
beforeEach(async () => {
  world = await deployWorld();
  world.operation("task-a");
});
afterEach(() => world.close());

/** Up to the captain's card for the second version, with the first live. */
async function waitingForTheClick(change = {}) {
  await world.approve("task-a", world.recipe(change));
  await world.begin("task-a", "production", world.versions.second);
  return world.cardNamed("Deploy Harbour site");
}

const nothingSent = () => {
  expect(world.server.commands).toEqual([]);
  expect(world.server.signIns).toEqual([]);
};

describe("before the captain's click", () => {
  it("signs in nowhere and runs nothing, whatever the crewmate runs or claims", async () => {
    await waitingForTheClick();
    const commands = world.commands("task-a");
    for (const step of ["check", "deploy", "verify", "rollback"] as const)
      expect(await commands.deploy({ do: "run", step })).toEqual({
        refused: expect.stringContaining("waits for the captain's click"),
      });
    // A claim of approval is only text: no command takes one.
    expect(
      await commands.deploy({
        do: "run",
        step: "deploy",
        approved: true,
        confirm: "captain",
      } as never),
    ).toHaveProperty("refused");
    expect(world.state("task-a")).toBe("confirm");
    nothingSent();
  });

  it("refuses commands here too, so a CI deploy waits for the same click", async () => {
    const ran = `${world.dir}/ci-started`;
    await world.approve("task-a", {
      ...world.recipe(),
      ssh: undefined,
      secrets: { CI_TOKEN: TOKEN_REF },
      steps: {
        deploy: [{ on: "here", run: `echo started > "${ran}"` }],
        verify: [{ on: "here", run: "true" }],
      },
    });
    await world.begin("task-a", "production", world.versions.second);
    expect(() => world.deploys().step("task-a", "deploy")).toThrow(/captain's click/);
    await expect(import("node:fs/promises").then((fs) => fs.readFile(ran))).rejects.toThrow();
    const card = await world.cardNamed("Deploy Harbour site");
    await world.press(card, "yes");
    expect((await world.step("task-a", "deploy")).state).toBe("passed");
  });

  it("is not passed by Always allowed, and never gives the key to another program", async () => {
    // Both secrets are Always allowed in this world.
    await waitingForTheClick({ secrets: { TOKEN: TOKEN_REF } });
    const crew = world.secrets.commandFor({ task: "task-a" });
    for (const ref of [SSH_KEY_REF, TOKEN_REF]) {
      const run = { argv: ["/bin/sh", "-c", "true"], env: { TOKEN: ref }, cwd: world.project };
      expect(await crew.check(run)).toEqual({ problem: "deploy" });
      expect(
        await crew.inject({ ...run, id: `take-${ref}`, reason: "Deploy it myself" }),
      ).toMatchObject({
        state: "unavailable",
      });
    }
    // The broker itself opens nothing for a deploy this service is not opening.
    const run = world.store.openRuns()[0]?.id ?? "";
    expect(await world.deploys().broker.prepare({ run })).toBeUndefined();
    nothingSent();
  });

  it.each([
    ["a call's voice", "voice", true],
    ["a card's own script", "frame", true],
    ["a phone, another computer or the captain's command", "chrome", false],
  ])("is not answered by %s", async (_, source, here) => {
    const card = await waitingForTheClick();
    world.captain.here = here;
    await expect(world.press(card, "yes", source)).rejects.toThrow(/first mate's computer/);
    // The pass alone, without the checked press, spends nothing.
    await world.deploys().decide(passOf(card, "yes"));
    expect(world.state("task-a")).toBe("confirm");
    nothingSent();
  });

  it("is not answered by a card an agent drew with the same button", async () => {
    const card = await waitingForTheClick();
    const [, yes] = card.actions;
    if (!yes) throw new Error("No button.");
    expect(() =>
      world.deploys().press({ id: "card-agents-own", author: "crewmate" }, yes, "chrome"),
    ).toThrow(/changed/);
    expect(() =>
      world.deploys().press({ id: "card-agents-own", author: "host" }, yes, "chrome"),
    ).toThrow(/changed/);
    expect(world.state("task-a")).toBe("confirm");
  });

  it("shows exactly what the click allows", async () => {
    await world.approve("task-a", world.recipe());
    await world.begin("task-a", "production", world.versions.first);
    await world.press(await world.cardNamed("Deploy Harbour site"), "yes");
    await world.step("task-a", "deploy");
    await world.step("task-a", "verify");
    world.operation("task-b");
    await world.begin("task-b", "production", world.versions.second);
    const { body } = await world.cardNamed("Deploy Harbour site");
    for (const shown of [
      "Harbour site",
      world.versions.second,
      world.versions.first,
      `deployer@127.0.0.1:${world.server.port()}`,
      world.server.fingerprint(),
      `release ${world.versions.second}`,
      `live-version ${world.versions.second}`,
      `release ${world.versions.first}`,
      SSH_KEY_REF,
      "Went live",
      // A commit's subject is the project's text, drawn as text.
      "Mend the &lt;b&gt;pier&lt;/b&gt;",
    ])
      expect(body).toContain(shown);
  });
});

describe("the captain's click", () => {
  it("lets that deploy run once, in the order the recipe names", async () => {
    await world.press(await waitingForTheClick(), "yes");
    expect(() => world.deploys().step("task-a", "verify")).toThrow(/Run deploy first/);
    expect(await world.step("task-a", "deploy")).toMatchObject({ state: "passed" });
    expect(() => world.deploys().step("task-a", "deploy")).toThrow(/ran once already/);
    await world.step("task-a", "verify");
    expect(world.server.commands).toEqual([
      `release ${world.versions.second}`,
      `live-version ${world.versions.second}`,
    ]);
    expect(world.deploys().status("task-a")).toMatchObject({
      deploy: { state: "ended", outcome: "live" },
      recipes: [{ live: { version: world.versions.second } }],
    });
    expect(world.server.signIns.filter((method) => method === "publickey").length).toBeGreaterThan(
      0,
    );
  });

  it("answers once: the same pass pressed again allows nothing", async () => {
    const card = await waitingForTheClick();
    await world.press(card, "yes");
    await world.step("task-a", "deploy");
    world.deploys().end("task-a");
    world.operation("task-b");
    await world.begin("task-b", "production", world.versions.second);
    await expect(world.press(card, "yes")).rejects.toThrow(/changed/);
    await world.deploys().decide(passOf(card, "yes"));
    expect(world.state("task-b")).toBe("confirm");
    expect(world.server.commands).toHaveLength(1);
  });

  it("covers its own version only", async () => {
    await world.press(await waitingForTheClick(), "yes");
    // Another version is another deploy, which waits for its own click.
    world.deploys().end("task-a");
    await world.begin("task-a", "production", world.versions.first);
    expect(world.state("task-a")).toBe("confirm");
    expect(() => world.deploys().step("task-a", "deploy")).toThrow(/captain's click/);
    nothingSent();
  });

  it("covers nothing once a saved row names another version", async () => {
    await world.press(await waitingForTheClick(), "yes");
    const run = world.store.openRuns()[0];
    if (!run) throw new Error("No deploy.");
    vi.spyOn(world.store, "openRuns").mockReturnValue([{ ...run, version: world.versions.first }]);
    expect(() => world.deploys().step("task-a", "deploy")).toThrow(
      /not confirmed this exact deploy/,
    );
    vi.restoreAllMocks();
    nothingSent();
  });

  it("covers nothing once the recipe changed, before or after it", async () => {
    const card = await waitingForTheClick();
    const changed = world.recipe({ minutes: 5 });
    await world.approve("task-a", changed);
    await expect(world.press(card, "yes")).rejects.toThrow(/changed/);
    world.deploys().end("task-a");

    await world.begin("task-a", "production", world.versions.second);
    await world.press(await world.cardNamed("Deploy Harbour site"), "yes");
    await world.approve("task-a", world.recipe());
    expect(() => world.deploys().step("task-a", "deploy")).toThrow(/recipe changed/);
    expect(world.state("task-a")).toBe("ended");
    nothingSent();
  });

  it("is gone when the app restarts", async () => {
    await world.press(await waitingForTheClick(), "yes");
    world.restart();
    expect(world.deploys().status("task-a").deploy).toMatchObject({ outcome: "interrupted" });
    expect(() => world.deploys().step("task-a", "deploy")).toThrow(/no deploy open/);
    nothingSent();
  });

  it("ends the deploy when it is a no", async () => {
    await world.press(await waitingForTheClick(), "no");
    expect(world.deploys().status("task-a").deploy).toMatchObject({ outcome: "cancelled" });
    nothingSent();
  });
});

describe("a rollback of production", () => {
  /** The first version live, then the second deployed and failing its verify. */
  async function failedDeploy(automaticRollback: boolean) {
    await world.approve("task-a", world.recipe({ automaticRollback }));
    await world.begin("task-a", "production", world.versions.first);
    await world.press(await world.cardNamed("Deploy Harbour site"), "yes");
    await world.step("task-a", "deploy");
    await world.step("task-a", "verify");
    world.operation("task-b");
    await world.begin("task-b", "production", world.versions.second);
    const card = await world.cardNamed("Deploy Harbour site");
    await world.press(card, "yes");
    await world.step("task-b", "deploy");
    world.server.answers.set(`live-version ${world.versions.second}`, { code: 1 });
    expect(await world.step("task-b", "verify")).toMatchObject({ state: "failed" });
    return card;
  }

  it("needs its own click when the first did not name it", async () => {
    const card = await failedDeploy(false);
    expect(card.body).toContain("a rollback asks you again");
    expect(() => world.deploys().step("task-b", "rollback")).toThrow(/did not cover a rollback/);
    world.deploys().end("task-b");
    await world.deploys().start("task-b", { server: "production", rollback: true });
    const own = await world.cardNamed("Roll Harbour site back");
    // It goes back to the version last proven live, not one before it.
    expect(world.deploys().status("task-b").deploy).toMatchObject({
      state: "confirm",
      version: world.versions.first,
      previous: world.versions.second,
    });
    expect(() => world.deploys().step("task-b", "rollback")).toThrow(/captain's click/);
    await world.press(own, "yes");
    await world.step("task-b", "rollback");
    await world.step("task-b", "verify");
    expect(world.server.commands.slice(-2)).toEqual([
      `release ${world.versions.first}`,
      `live-version ${world.versions.first}`,
    ]);
    expect(world.deploys().status("task-b").recipes[0]?.live?.version).toBe(world.versions.first);
  });

  it("runs under the click that named it, once a step failed", async () => {
    const card = await failedDeploy(true);
    expect(card.body).toContain("your click also allows its rollback");
    await world.step("task-b", "rollback");
    await world.step("task-b", "verify");
    expect(world.deploys().status("task-b")).toMatchObject({
      deploy: { outcome: "rolled-back" },
      recipes: [{ live: { version: world.versions.first } }],
    });
  });

  it("does not run while nothing failed", async () => {
    await world.approve("task-a", world.recipe({ automaticRollback: true }));
    await world.begin("task-a", "production", world.versions.first);
    await world.press(await world.cardNamed("Deploy Harbour site"), "yes");
    await world.step("task-a", "deploy");
    await world.step("task-a", "verify");
    world.operation("task-b");
    await world.begin("task-b", "production", world.versions.second);
    await world.press(await world.cardNamed("Deploy Harbour site"), "yes");
    expect(() => world.deploys().step("task-b", "rollback")).toThrow(/Nothing was deployed/);
    await world.step("task-b", "deploy");
    expect(() => world.deploys().step("task-b", "rollback")).toThrow(/No step failed/);
  });
});

describe("a recipe that hides production behind another name", () => {
  it.each([
    ["the same machine", {}],
    ["a production secret", { ssh: undefined, secrets: { TOKEN: TOKEN_REF } }],
  ])("waits for the click when it reaches %s", async (_, change) => {
    await world.approve("task-a", world.recipe({ secrets: { TOKEN: TOKEN_REF } }));
    const here = { deploy: [{ on: "here", run: "true" }], verify: [{ on: "here", run: "true" }] };
    const other = { ...world.recipe(), server: "staging", production: false, ...change };
    const answer = world
      .deploys()
      .propose("task-a", "ssh" in change ? { ...other, steps: here } : other);
    await answer;
    const card = await world.cardNamed("deploys to staging");
    expect(card.body).toContain("shares a server or a secret");
    await world.press(card, "yes");
    await world.begin("task-a", "staging", world.versions.second);
    expect(world.state("task-a")).toBe("confirm");
  });
});

it("keeps every secret value out of the saved record and the crewmate's answers", async () => {
  await world.press(await waitingForTheClick({ secrets: { TOKEN: TOKEN_REF } }), "yes");
  await world.step("task-a", "deploy");
  const said = JSON.stringify([
    world.store.history("harbour-site", "production"),
    world.deploys().status("task-a"),
    world.told,
    [...world.cards.values()],
  ]);
  expect(said).not.toContain(TOKEN_VALUE);
  expect(said).not.toContain("PRIVATE KEY");
});
