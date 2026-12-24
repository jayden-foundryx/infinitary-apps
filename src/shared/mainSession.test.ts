import { expect, test } from "vitest";
import { GENERAL_MAIN_SESSION, handoverSchema, mainSessionEntrySchema } from "./mainSession";

const handover = {
  id: "h1",
  sessionId: GENERAL_MAIN_SESSION,
  kind: "validate",
  title: "Double charge at checkout",
  goal: "Find why checkout sometimes charges twice.",
  captainWords: "Checkout sometimes charges twice. Can we confirm why first?",
};

test("a handover needs the captain's own words", () => {
  expect(handoverSchema.parse(handover)).toMatchObject({ decisions: [], repoIds: [] });
  expect(handoverSchema.safeParse({ ...handover, captainWords: "" }).success).toBe(false);
});

test("a conversation holds only the entries its views know", () => {
  const entry = { type: "handover", id: "e1", at: 1, handover, taskIds: [] };
  expect(mainSessionEntrySchema.safeParse(entry).success).toBe(true);
  expect(mainSessionEntrySchema.safeParse({ ...entry, type: "progress" }).success).toBe(false);
});
