import type { HandoverKind } from "@shared/mainSession";
import { handoverKindSchema } from "@shared/mainSession";
import { Type } from "typebox";
import { type BoundTool, boundTool, stringEnum } from "../session/tools";

/** What the model names in a handover; the host fills in the captain's words from the messages. */
export type HandOverInput = {
  kind: HandoverKind;
  title: string;
  goal: string;
  messages: string[];
  decisions?: string[];
  repositories?: string[];
  validated_by?: string;
};

export type MainSessionToolHost = {
  handOver(input: HandOverInput): string;
  scratchCopy(repository: string): Promise<string>;
  handedOver(task?: string): string;
  withdrawApproval(call: string): string;
};

/**
 * The main session's own tools beside its backend's coding set
 * (docs/main-sessions.md, "What it can reach"). Each answer is the host's;
 * a refusal is thrown in words that say what passes.
 */
// i18n-exempt: tool words served only to the main session's model
export function mainSessionTools(host: MainSessionToolHost): BoundTool[] {
  return [
    boundTool({
      name: "hand_over",
      label: "Hand over to the first mate",
      description:
        "Hand one piece of work the captain asked for, or agreed to, to the first mate, who makes the tasks and has the crew do them. It answers at once; the result comes back here as a message when the work ends.",
      parameters: Type.Object({
        kind: stringEnum(handoverKindSchema.options, {
          description:
            "validate: reproduce a bug and find its cause, changing nothing. change: make a change; a bug's fix goes here once the captain confirmed its cause. answer: investigate a question, changing nothing. deploy: carry out a deploy by the project's recipe.",
        }),
        title: Type.String({ description: "A short name for the work." }),
        goal: Type.String({
          description: "One plain sentence: only the outcome the captain asked for.",
        }),
        messages: Type.Array(Type.String(), {
          description:
            "The ids of the captain's messages here that ask for this work or agree to it, oldest first. They go along word for word and are its only consent.",
        }),
        decisions: Type.Optional(
          Type.Array(Type.String(), {
            description:
              "What the conversation settled: decisions made, options turned down and why, and what a scratch copy showed. One each.",
          }),
        ),
        repositories: Type.Optional(
          Type.Array(Type.String(), {
            description:
              "The repositories it touches, by name or id; each becomes a task of its own. Leave it out when the project holds one.",
          }),
        ),
        validated_by: Type.Optional(
          Type.String({
            description:
              "For a bug's fix: the validation task, by key or id, whose cause the captain confirmed. Include the message that confirmed it in messages.",
          }),
        ),
      }),
      run: (input) => ({ text: host.handOver(input) }),
    }),
    boundTool({
      name: "scratch_copy",
      label: "Copy a repository to try something",
      description:
        "Answer the folder of your own copy of one of the project's repositories, made from its last commits when there is none yet. Change, build and run there as you like: it is a sketch that never merges.",
      parameters: Type.Object({
        repository: Type.String({ description: "The repository, by name or id." }),
      }),
      run: async (input) => ({ text: await host.scratchCopy(input.repository) }),
    }),
    boundTool({
      name: "handed_over",
      label: "Read handed-over work",
      description:
        "Where the work you handed over stands, newest first. Name a task to read its latest report whole.",
      parameters: Type.Object({
        task: Type.Optional(
          Type.String({ description: "A task of a handover of yours, by key or id." }),
        ),
      }),
      run: (input) => ({ text: host.handedOver(input.task) }),
    }),
    boundTool({
      name: "withdraw_approval",
      label: "Take back an approval question",
      description:
        "Take down the card that asks the captain about a stopped call of yours, when you no longer need that call.",
      parameters: Type.Object({
        call: Type.String({ description: "The stopped call's key, act- and what follows it." }),
      }),
      run: (input) => ({ text: host.withdrawApproval(input.call) }),
    }),
  ];
}
