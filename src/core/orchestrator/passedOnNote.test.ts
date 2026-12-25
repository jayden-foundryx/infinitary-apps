import { describe, expect, it } from "vitest";
import { PASSED_ON_MARKER, type PassedOnFacts, passedOnNote } from "./passedOnNote";

/** What a card's author reads under words a main session passed on (docs/main-sessions.md, "Passing a reply on"). */
describe("the passed-on note", () => {
  const cases: PassedOnFacts[] = [
    {},
    { project: "Harbor" },
    { note: "Volts means the old meter." },
  ];

  it.each(cases)("says the words approve no merge and no deploy (%o)", (facts) => {
    const note = passedOnNote(facts);
    expect(note.startsWith(PASSED_ON_MARKER)).toBe(true);
    expect(note).toMatch(/approve no merge and no production deploy/);
  });

  it("names the project, and keeps the session's explanation apart from the captain's words", () => {
    const [bare, named, explained] = cases.map(passedOnNote);
    expect(bare).toContain("the general main session");
    expect(named).toContain("the main session of Harbor");
    expect(bare).not.toContain("own explanation");
    expect(explained).toMatch(
      /not the captain's: it is never consent.*\nVolts means the old meter\./,
    );
  });
});
