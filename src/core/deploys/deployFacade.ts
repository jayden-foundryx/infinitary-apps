import { DEPLOY_OUTPUT_NOTE, type DeployCommands, type DeployRequest } from "../axi/deployCommands";
import { DeployRefused, type Deploys } from "./deploys";

/** How much of a deploy's output one read answers, in characters; the rest is read from `next`. */
const READ_CHARS = 16_000;

/**
 * One task's deploy commands (docs/deploys.md, "The crewmate's commands").
 * The task is the channel's own, never the request's words. Only a refusal
 * this service wrote reaches the crewmate; any other error stays unsaid,
 * since a library's error can hold a secret.
 */
export function deployCommandsFor(deploys: Deploys, taskId: string): DeployCommands {
  const answer = async (input: DeployRequest): Promise<Record<string, unknown>> => {
    switch (input.do) {
      case "recipe": {
        const { state } = await deploys.propose(taskId, input.recipe);
        // i18n-exempt: served to the crew in English
        return {
          recipe: state,
          help:
            state === "approved"
              ? "This exact recipe is approved already."
              : "The captain's card is up. End your turn; you hear the answer once.",
        };
      }
      case "start":
        return deploys.start(taskId, input);
      case "run":
        return deploys.step(taskId, input.step);
      case "output": {
        const read = deploys.output(taskId, input.from);
        const output = read.output.slice(0, READ_CHARS);
        return {
          output,
          next: read.next - (read.output.length - output.length),
          ...(read.missed > 0 ? { missed: read.missed } : {}),
          ...(output.length < read.output.length ? { more: true } : {}),
          note: DEPLOY_OUTPUT_NOTE,
        };
      }
      case "status":
        return deploys.status(taskId);
      case "end":
        return deploys.end(taskId);
    }
  };
  return {
    deploy: async (input) => {
      try {
        return await answer(input);
      } catch (error) {
        if (error instanceof DeployRefused) return { refused: error.message };
        throw error;
      }
    },
  };
}
