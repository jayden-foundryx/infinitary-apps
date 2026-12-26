import { handoverKindSchema } from "@shared/mainSession";
import { describe, expect, it } from "vitest";
import { HANDOVER_MARKER, type HandoverFacts, handoverNote } from "./handoverNote";
import { captainTurn, renderWake } from "./wakes";

const facts: HandoverFacts = {
  id: "handover-1",
  kind: "change",
  title: "Blue header",
  goal: "The header is blue.",
  decisions: [],
  session: "Harbor",
  repositories: [{ id: "repo-app", name: "app" }],
};

/** What the first mate reads under words a main session handed over (docs/main-sessions.md, "Handing over"). */
describe("the handover note", () => {
  it.each(handoverKindSchema.options)("says a %s handover's own lines carry no consent", (kind) => {
    const note = handoverNote({ ...facts, kind });
    expect(note.startsWith(HANDOVER_MARKER)).toBe(true);
    expect(note).toMatch(/the session's, not the captain's.*never consent, approval/);
  });

  it("keeps a validation read-only and a deploy an operation", () => {
    expect(handoverNote({ ...facts, kind: "validate" })).toMatch(/read-only.*Start no fix/s);
    expect(handoverNote({ ...facts, kind: "deploy" })).toMatch(/an operation, never a code change/);
  });

  it("names the validation a fix stands on, and leaves out what a handover does not hold", () => {
    expect(handoverNote({ ...facts, validatedBy: "FI-7" })).toContain("validated by FI-7");
    const bare = handoverNote({ ...facts, session: undefined, repositories: [] });
    expect(bare).toContain("the general main session");
    expect(bare).not.toMatch(/Repositories:|Settled in|validated by/);
  });

  it("follows the captain's words on the turn that carries it, and no other turn", () => {
    const turn = (handover?: HandoverFacts) =>
      renderWake(
        captainTurn(
          "Make it blue",
          false,
          [],
          "ask-1",
          undefined,
          undefined,
          undefined,
          undefined,
          handover,
        ),
      );
    expect(turn(facts).indexOf("Make it blue")).toBeGreaterThanOrEqual(0);
    expect(turn(facts).indexOf("Make it blue")).toBeLessThan(turn(facts).indexOf(HANDOVER_MARKER));
    expect(turn()).not.toContain(HANDOVER_MARKER);
  });
});
