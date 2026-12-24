import { type Card, FIRSTMATE_CARD_META } from "@shared/cards";
import { DEPLOY_PASS } from "@shared/deploys";
import { expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { asTheVoice } from "../askedFromTheCommand";

// Intent: the captain's final confirm on a production deploy
// (docs/deploys.md, "The production lock"). The deploy service judges each
// press before the card closes; these hold the card's side of that.

fakeCrewTimersEachTest();

function deployCard() {
  const h = setup(fakeCrewmate());
  const decide = vi.fn(async () => {});
  const check = vi.fn();
  h.supervisor.hostOps.setSecretsDecision(decide);
  h.supervisor.hostOps.setDeployPress(check);
  const id = "card-deploy-run-1";
  h.supervisor.cards.hostCards.raiseHostCard({
    id,
    title: "Deploy the harbour site?",
    body: "<p>One deploy.</p>",
    meta: FIRSTMATE_CARD_META,
    actions: [
      {
        id: "yes",
        label: "Deploy",
        effect: { kind: "host", op: "secrets-decision", arg: `${DEPLOY_PASS}yes` },
      },
    ],
  });
  const card = () => h.supervisor.cards.shown(id) as Card;
  const press = (source: "chrome" | "voice") =>
    h.supervisor.cardActions.act(id, "yes", source, null, {
      id: `press-${source}`,
      ...(card().offerId ? { offerId: card().offerId } : {}),
      ...(card().lifecycleId ? { lifecycleId: card().lifecycleId } : {}),
      input: { kind: source === "voice" ? "voice" : "native" },
    } as never);
  return { decide, check, card, press };
}

it("hands the press and where it came from to the deploy service before the pass is spent", async () => {
  const { decide, check, press } = deployCard();
  press("chrome");
  await tick();
  expect(check).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: "card-deploy-run-1", author: "host" }),
    expect.objectContaining({ id: "yes" }),
    "chrome",
  );
  expect(decide).toHaveBeenCalledExactlyOnceWith(`${DEPLOY_PASS}yes`, undefined);
});

it("spends nothing and keeps the card when the deploy service refuses the press", async () => {
  const { decide, check, card, press } = deployCard();
  check.mockImplementation(() => {
    throw new Error("Only here.");
  });
  expect(() => press("chrome")).toThrow("Only here.");
  await tick();
  expect(decide).not.toHaveBeenCalled();
  expect(card()).toBeDefined();
});

it("never lets a call's voice press it", async () => {
  const { decide, card, press } = deployCard();
  expect(() => asTheVoice(() => press("voice"))).toThrow(/own click on the screen/);
  await tick();
  expect(decide).not.toHaveBeenCalled();
  expect(card()).toBeDefined();
});
